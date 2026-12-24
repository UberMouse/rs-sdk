import { describe, expect, test } from 'bun:test';
import { toolCheckers } from '../sources/conditions';
import { parseConfigs } from '../sources/configs';
import { collectConstants } from '../sources/constants';
import {
    gatedSets,
    placeGates,
    proposalDigest,
    proposalText,
    reviewGates,
    type CuratedGate,
} from '../sources/gate-curation';
import { scanGates, scanTrigger, untimedQueues } from '../sources/gate-scan';
import { CROSS, type GateCandidate, type GateScanInput } from '../sources/gate-types';
import { parseCallables, parseQueues, parseTriggers } from '../sources/triggers';
import type { Quest, Tile } from '../types';

// The door procs as doors/scripts/door_procs.rs2 and open_and_close_doors.rs2 have them, cut down: a call
// of one crosses the loc, and ~check_axis is true on the loc's own tile.
const DOORS = `[proc,check_axis](coord $coord, coord $loc_coord, int $angle)(boolean)
if (coordz($coord) = coordz($loc_coord)) {
    return(true);
}
return(false);

[proc,open_and_close_door](loc $replacement, boolean $entering, boolean $play_locked_synth)
p_teleport(loc_coord);
`;
const TELEPORT = `[proc,player_teleport_normal](coord $coord)
p_telejump($coord);
`;
// A random event moves the player, which is not passage (gate-walker.ts INCIDENTAL).
const MACRO = `[proc,macro_event_go]
p_teleport(0_30_30_0_0);
`;
const LOADOUT = `[proc,has_entrana_restricted_items]()(boolean)
if (inv_totalcat(inv, weapon_axe) > 0) {
    return(true);
}
return(false);

[proc,wearing_robes]()(boolean)
if (inv_total(worn, robe) > 0 & inv_total(worn, boots) > 0) {
    return(true);
}
return(false);
`;
// One door per condition form, in the shapes the game's doors use.
const QUESTS = `[oploc1,completedoor]
if (%cookquest < ^cook_complete) {
    mes("The door is locked.");
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,stagedoor]
if (%cookquest >= ^cook_started) {
    ~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);
    return;
}
mes("The door is locked.");

[oploc1,windowdoor]
if (%cookquest = ^cook_started) {
    ~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);
}

[oploc1,sidecave]
if (%cookquest = ^cook_started) {
    %cookquest = ^cook_found_cave;
}
p_telejump(0_50_50_1_1);

[oploc1,blockdoor]
if (%cookquest = ^cook_started) {
    mes("Not now.");
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,guilddoor]
if (stat(cooking) < 32) {
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,hatdoor]
def_boolean $inside = ~check_axis(coord, loc_coord, loc_angle);
if ($inside = false) {
    if (inv_total(worn, chefs_hat) < 1) {
        return;
    }
}
~open_and_close_door(next, $inside, false);

[oploc1,keydoor]
if (inv_total(inv, brasskey) = 0) {
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,tollgate]
if (inv_total(inv, coins) < 10) {
    return;
}
inv_del(inv, coins, 10);
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,ticketgate]
if (inv_total(inv, ticket) < 1) {
    return;
}
inv_del(inv, ticket, 1);
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,membergate]
if (map_members = ^false) {
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,monkgate]
if (~has_entrana_restricted_items = true) {
    return;
}
p_telejump(1_44_52_18_3);

[oploc1,westwall]
if (coordx(coord) < coordx(loc_coord)) {
    p_teleport(movecoord(loc_coord, 1, 0, 0));
    return;
}
if (stat(agility) < 5) {
    return;
}
p_teleport(movecoord(loc_coord, -1, 0, 0));

[oploc1,crumblywall]
if (coordx(coord) > coordx(loc_coord)) {
    mes("You cannot climb the wall from this side.");
    return;
}
if (stat(agility) < 5) {
    return;
}
p_teleport(movecoord(loc_coord, 1, 0, 0));

[oploc1,shed]
def_boolean $entering = ~check_axis(coord, loc_coord, loc_angle);
~open_and_close_door(next, $entering, false);
if ($entering = false) {
    if (inv_total(worn, staff) > 0 & map_members = ^true) {
        ~player_teleport_normal(0_50_149_20_56);
    }
}

[oploc1,barrier]
if (%cookquest = ^cook_after) {
    p_telejump(0_53_54_31_29);
}

[oploc1,robedoor]
if (~wearing_robes = false) {
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oplocu,usedoor]
if (last_useitem ! brasskey) {
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,altar]
if (stat(prayer) >= stat_base(prayer)) {
    mes("Full.");
} else {
    mes("Recharged.");
}
p_teleport(0_40_149_28_37);

[oploc1,gangdoor]
if (%phoenixgang = ^phoenix_complete) {
    ~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);
}

[oploc1,randomdoor]
if (%cookquest >= ^cook_started) {
    ~macro_event_go;
}

[oploc1,weirddoor] @weird(1);
[label,weird](int $side) {
    p_teleport(loc_coord);
}

[oploc1,plaindoor]
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,greegate]
if (inv_totalcat(worn, greegree) = 0) {
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[proc,axe_checker](boolean $levelcheck)(namedobj)
if (inv_total(inv, rune_axe) > 0) {
    return(rune_axe);
}
if (inv_total(inv, bronze_axe) > 0) {
    return(bronze_axe);
}
return(null);

[proc,cape_checker]()(namedobj)
if (inv_total(inv, god_cape) > 0) {
    return(god_staff);
}
return(null);

[proc,can_pass_clear]()(boolean)
if (inv_totalcat(worn, armour_body) > 0) {
    return(false);
}
return(true);

[oploc1,cleardoor]
if (~can_pass_clear() = false) {
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,axetree]
def_namedobj $axe = ~axe_checker(false);
if ($axe = null) {
    return;
}
p_teleport(0_50_50_9_9);

[oploc1,qpdoor]
if (%qp < 32) {
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,guarddoor]
if (npc_find(coord, guard, 5, 0) = true) {
    mes("Halt!");
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,mapcave]
def_int $outcome = ~cave_check;
if ($outcome = 1) {
    p_teleport(0_50_50_2_2);
    return;
}
p_teleport(0_50_50_3_3);

[oploc1,drawportal]
def_int $rand = random(3);
if ($rand = 0) {
    p_teleport(0_50_50_4_4);
    return;
}
p_teleport(0_50_50_5_5);

[oploc1,choicedoor]
if (~p_choice2("Yes", 1, "No", 2) = 1) {
    ~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);
}

[oploc1,tiledoor]
if (loc_coord = 0_50_50_6_6) {
    p_teleport(0_50_50_7_7);
    return;
}
p_teleport(0_50_50_8_8);

[oploc1,ruinsdoor]
if (%cookquest >= ^cook_complete) {
    mes("The temple is in ruins.");
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,latedoor]
if (%cookquest < ^cook_found_cave) {
    mes("Not yet.");
    return;
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,splitgate]
if (%cookquest < ^cook_complete) {
    if (inv_total(inv, coins) < 10) {
        return;
    }
    inv_del(inv, coins, 10);
}
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,oldladder]
if (%cookquest < ^cook_complete) {
    p_telejump(0_50_50_10_10);
    return;
}
p_telejump(0_50_50_11_11);

[oploc1,gangexit]
if (%phoenixgang < ^phoenix_complete) {
    p_telejump(0_50_50_12_12);
}
`;
const FILES: [string, string][] = [
    ['doors/scripts/door_procs.rs2', DOORS],
    ['skill_magic/scripts/teleport.rs2', TELEPORT],
    ['macro events/scripts/event.rs2', MACRO],
    ['areas/loadout.rs2', LOADOUT],
    ['quests/test.rs2', QUESTS],
];
const constants = collectConstants([
    [
        'quest.constant',
        [
            '^cook_started = 1',
            '^cook_found_cave = 2',
            '^cook_complete = 3',
            '^cook_after = 4',
            '^phoenix_complete = 5',
            '^true = 1',
            '^false = 0',
        ].join('\n'),
    ],
]);
const quest = (id: string, varp: string, complete: number, or?: Quest['or']): Quest => ({
    id,
    varp,
    varpId: 1,
    complete,
    stages: {},
    source: '',
    ...(or ? { or } : {}),
});
const QUEST_TABLE = [
    quest('cook', 'cookquest', 3),
    quest('arrav', 'blackarmgang', 5, [{ varp: 'phoenixgang', varpId: 2, complete: 5 }]),
];
const INPUT: GateScanInput = {
    triggers: FILES.flatMap(([f, t]) => parseTriggers(f, t)),
    callables: FILES.flatMap(([f, t]) => parseCallables(f, t)),
    constants,
    quests: QUEST_TABLE,
    loadoutProcs: {
        entrana: { call: '~has_entrana_restricted_items', trueWhen: 'banned' },
        clearloadout: { call: '~can_pass_clear', trueWhen: 'clear' },
    },
    names: new Set(['next', 'brasskey', 'chefs_hat', 'coins', 'ticket', 'staff', 'robe', 'boots', 'guard']),
    tools: new Map([['~axe_checker', ['weapon_axe']]]),
};
const candidates = scanGates(INPUT);
/** The line of quests/test.rs2 a needle is first on, as a script cites it. */
const line = (needle: string): string => `quests/test.rs2:${QUESTS.split('\n').findIndex(l => l.includes(needle)) + 1}`;
const source = 'quests/test.rs2:2';
const at = (x: number, z: number, level = 0): Tile => ({ level, x, z });
const scanned = (trigger: string): GateCandidate => {
    const c = candidates.find(x => x.trigger === trigger);
    if (!c) throw new Error(`no candidate ${trigger}`);
    return c;
};
const move = (trigger: string, to = CROSS) => scanned(trigger).moves.find(m => m.to === to);

describe('scanTrigger', () => {
    const scan = scanTrigger(INPUT);

    test("a candidate as scanGates has it; a loc or npc op's move with no condition by its tiles; else null", () => {
        expect(scan(INPUT.triggers.find(t => t.target === 'completedoor')!)).toEqual({
            candidate: scanned('oploc1,completedoor'),
        });
        expect(
            scan(parseTriggers('t.rs2', '[opnpc1,wizard]\nmes("Off you go.");\np_telejump(0_50_50_11_11);\n')[0]!),
        ).toEqual({
            moves: ['0_50_50_11_11'],
        });
        expect(scan(parseTriggers('t.rs2', '[oploc1,crate]\nmes("Empty.");\n')[0]!)).toBeNull();
    });
});

describe('scanGates: each condition form', () => {
    test('a quest done: quest:<id>', () => {
        expect(scanned('oploc1,completedoor').kind).toBe('gate');
        expect(gatedSets(move('oploc1,completedoor'))).toEqual([['quest:cook']]);
    });

    test('a quest stage, >=: quest:<id>>=<stage>, named by its constant', () => {
        expect(gatedSets(move('oploc1,stagedoor'))).toEqual([['quest:cook>=1']]);
        expect(scanned('oploc1,stagedoor').stages).toEqual({ 'quest:cook>=1': '^cook_started' });
    });

    test('one exact stage short of complete: a quest window, no move left', () => {
        expect(scanned('oploc1,windowdoor')).toMatchObject({ kind: 'quest-window', moves: [] });
        expect(scanned('oploc1,windowdoor').windows).toEqual([
            `cross: \`%cookquest = ^cook_started\` (${line('[oploc1,windowdoor]').replace(/\d+$/, n => `${Number(n) + 1}`)})`,
        ]);
    });

    test('a check that only advances the quest: a side effect, the jump free', () => {
        expect(scanned('oploc1,sidecave').kind).toBe('side-effect');
        expect(move('oploc1,sidecave', '0_50_50_1_1')?.options).toEqual([{ requires: [], sides: [] }]);
    });

    test('shut only during one stage: a temporary block', () => {
        expect(scanned('oploc1,blockdoor').kind).toBe('temporary-block');
        expect(gatedSets(move('oploc1,blockdoor'))).toEqual([]);
    });

    test('a level: skill:<skill>:<level>', () =>
        expect(gatedSets(move('oploc1,guilddoor'))).toEqual([['skill:cooking:32']]));

    test('an item worn, checked from one side only: the free side and the gated one', () =>
        expect(move('oploc1,hatdoor')?.options).toEqual([
            { requires: [], sides: ['loc'] },
            { requires: ['item:chefs_hat:worn'], sides: ['far'] },
        ]));

    test('an item held, and a use-item op: item:<obj>:held', () => {
        expect(gatedSets(move('oploc1,keydoor'))).toEqual([['item:brasskey:held']]);
        expect(gatedSets(move('oplocu,usedoor'))).toEqual([['item:brasskey:held']]);
    });

    test('coins checked and taken: coins:<n>, the check met by the toll', () =>
        expect(gatedSets(move('oploc1,tollgate'))).toEqual([['coins:10']]));

    test('an obj checked and taken: consume:<obj>:<n>, not held as well', () =>
        expect(gatedSets(move('oploc1,ticketgate'))).toEqual([['consume:ticket:1']]));

    test('a members check: members', () => expect(gatedSets(move('oploc1,membergate'))).toEqual([['members']]));

    test('a loadout proc returning false: loadout:<id>', () =>
        expect(gatedSets(move('oploc1,monkgate', '1_44_52_18_3'))).toEqual([['loadout:entrana']]));

    test('a compass side: the check applies east of the loc, the west side is free', () =>
        expect(move('oploc1,westwall')?.options).toEqual([
            { requires: [], sides: ['west'] },
            { requires: ['skill:agility:5'], sides: ['east'] },
        ]));

    test('a jump past a free door: the door crosses free, the jump needs the staff worn on a members world', () => {
        expect(move('oploc1,shed')?.options).toEqual([{ requires: [], sides: [] }]);
        expect(move('oploc1,shed', '0_50_149_20_56')?.options).toEqual([
            { requires: ['item:staff:worn', 'members'], sides: ['far'] },
        ]);
    });

    test('a stage past complete, compared exactly: quest:<id>>=<stage>, not a window', () => {
        expect(gatedSets(move('oploc1,barrier', '0_53_54_31_29'))).toEqual([['quest:cook>=4']]);
        expect(scanned('oploc1,barrier').stages).toEqual({ 'quest:cook>=4': '^cook_after' });
    });

    test('a parameterless condition proc reads as its condition', () =>
        expect(gatedSets(move('oploc1,robedoor'))).toEqual([['item:boots:worn', 'item:robe:worn']]));

    test('an unreadable check on a readable subject, taken both ways, needs nothing', () =>
        expect(scanned('oploc1,altar')).toMatchObject({
            kind: 'side-effect',
            moves: [{ to: '0_40_149_28_37', options: [{ requires: [], sides: [] }] }],
        }));

    test("done on one of a quest's `or` varps: other:<text>, as quest:<id> takes either", () =>
        expect(gatedSets(move('oploc1,gangdoor'))).toEqual([
            [`other:\`%phoenixgang = ^phoenix_complete\` (${line('%phoenixgang')})`],
        ]));

    test('not candidates: a move inside a random event, and a door with no condition', () => {
        expect(candidates.find(c => c.trigger === 'oploc1,randomdoor')).toBeUndefined();
        expect(candidates.find(c => c.trigger === 'oploc1,plaindoor')).toBeUndefined();
    });

    test('a construct the parser does not read: unclear, naming it', () =>
        expect(scanned('oploc1,weirddoor')).toMatchObject({
            kind: 'unclear',
            why: `\`(int $side) {\` (${line('[label,weird]')}) is not read`,
        }));
});

describe('scanGates: obj categories, quest points, and conditions it cannot read', () => {
    test('a tool checker is a proc returning objs of one category, or null', () => {
        const callables = INPUT.callables;
        const categories = new Map([
            ['rune_axe', 'weapon_axe'],
            ['bronze_axe', 'weapon_axe'],
        ]);
        expect(toolCheckers(callables, categories)).toEqual({
            tools: new Map([['~axe_checker', ['weapon_axe']]]),
            accepts: new Map([['~axe_checker', [{ obj: 'rune_axe' }, { obj: 'bronze_axe' }]]]),
            skipped: [
                '~cape_checker (quests/test.rs2:' +
                    `${Number(line('[proc,cape_checker]').split(':')[1])}): returns god_staff under \`inv_total(inv, god_cape) > 0\`, which does not test it`,
            ],
        });
        // An obj with no category: not a checker, and said so.
        expect(toolCheckers(callables, new Map([['rune_axe', 'weapon_axe']])).skipped).toContain(
            `~axe_checker (${line('[proc,axe_checker]')}): bronze_axe has no category`,
        );
    });

    test('a checker returning several values is skipped, naming it', () => {
        const text = `[proc,pair_checker]()(obj, int)
if (inv_total(inv, rune_axe) > 0) {
    return(rune_axe, 1);
}
return(null);
`;
        expect(toolCheckers(parseCallables('test.rs2', text), new Map([['rune_axe', 'weapon_axe']])).skipped).toEqual([
            '~pair_checker (test.rs2:1): returns 2 values (line 3)',
        ]);
    });

    test('a tool checker against null: any obj of its category, held or worn', () =>
        expect(gatedSets(move('oploc1,axetree', '0_50_50_9_9'))).toEqual([
            ['category:weapon_axe:held'],
            ['category:weapon_axe:worn'],
        ]));

    test('inv_totalcat: category:<category>:worn|held', () =>
        expect(gatedSets(move('oploc1,greegate'))).toEqual([['category:greegree:worn']]));

    test('%qp: questpoints:<n>', () => expect(gatedSets(move('oploc1,qpdoor'))).toEqual([['questpoints:32']]));

    test('a loadout proc that returns true when clear, called with empty parens: loadout:<id>', () =>
        expect(gatedSets(move('oploc1,cleardoor'))).toEqual([['loadout:clearloadout']]));

    test('an unread condition that decides whether it moves: a candidate naming it', () =>
        expect(scanned('oploc1,guarddoor')).toMatchObject({
            kind: 'unclear',
            moves: [{ to: CROSS, options: [{ requires: [], sides: [] }] }],
            unread: [`\`npc_find(coord, guard, 5, 0) = true\` (${line('npc_find(coord, guard')})`],
        }));

    test('an unread condition that decides where it lands: a candidate naming it', () =>
        expect(scanned('oploc1,mapcave')).toMatchObject({
            kind: 'unclear',
            unread: [`\`$outcome = 1\` (${line('if ($outcome = 1)')})`],
        }));

    test('not unread: a random draw held in a local, a dialogue choice, and a fact about the loc alone', () => {
        for (const t of ['oploc1,drawportal', 'oploc1,choicedoor', 'oploc1,tiledoor'])
            expect(candidates.find(c => c.trigger === t)).toBeUndefined();
    });
});

describe('scanGates: a quest stage taken the negated way', () => {
    test('refused once the quest is done: no move left, a quest window', () =>
        expect(scanned('oploc1,ruinsdoor')).toMatchObject({
            kind: 'quest-window',
            moves: [],
            windows: [`cross: \`%cookquest < ^cook_complete\` (${line('%cookquest >= ^cook_complete')})`],
        }));

    test('refused until a stage: quest:<id>>=<stage>, named by its constant', () => {
        expect(gatedSets(move('oploc1,latedoor'))).toEqual([['quest:cook>=2']]);
        expect(scanned('oploc1,latedoor').stages).toEqual({ 'quest:cook>=2': '^cook_found_cave' });
    });

    test('a toll until the quest is done and free after: both ways stay, the toll needs no window', () =>
        expect(scanned('oploc1,splitgate')).toMatchObject({
            kind: 'gate',
            moves: [{ to: CROSS, options: [{ requires: ['coins:10'] }, { requires: ['quest:cook'] }] }],
            windows: [],
        }));

    test('a landing only before the quest is done, another after: the first is a window', () =>
        expect(scanned('oploc1,oldladder')).toMatchObject({
            kind: 'gate',
            moves: [{ to: '0_50_50_11_11', options: [{ requires: ['quest:cook'] }] }],
            windows: [
                `0_50_50_10_10: \`%cookquest < ^cook_complete\` (quests/test.rs2:${Number(line('[oploc1,oldladder]').split(':')[1]) + 1})`,
            ],
        }));

    test("before done on one of a quest's `or` varps: not settled, other:<text>", () =>
        expect(gatedSets(move('oploc1,gangexit', '0_50_50_12_12'))).toEqual([
            [`other:\`%phoenixgang < ^phoenix_complete\` (${line('%phoenixgang < ^phoenix_complete')})`],
        ]));
});

/** A curated gate entry, cited at `source`. */
const gate = (trigger: string, requires: string[][], more: Partial<CuratedGate> = {}): CuratedGate => ({
    trigger,
    kind: 'gate',
    requires,
    source,
    ...more,
});

describe('reviewGates', () => {
    const files = new Map(FILES);

    test('a candidate gates.ts does not review is listed (the build fails on any: failed() in report.test.ts)', () => {
        const review = reviewGates(candidates, [], files);
        expect(review.unreviewed).toContain('oploc1,completedoor (quests/test.rs2:1): gate');
        expect(review.unreviewed).toHaveLength(candidates.length);
    });

    test('an entry the scan agrees with passes; one the scan no longer finds is stale', () => {
        const review = reviewGates(
            candidates,
            [
                gate('oploc1,completedoor', [['quest:cook']]),
                gate('oploc1,hatdoor', [['item:chefs_hat:worn']], { from: 'far' }),
                gate('oploc1,shed', [['item:staff:worn', 'members']], { to: '0_50_149_20_56', from: 'far' }),
                gate('oploc1,gone', [['members']]),
            ],
            files,
        );
        expect(review.invalid).toEqual([]);
        expect(review.stale).toEqual(['oploc1,gone (quests/test.rs2:2)']);
    });

    test('an entry at odds with the scan needs a why; with one it passes', () => {
        const odd = gate('oploc1,guilddoor', [['skill:cooking:40']]);
        expect(reviewGates(candidates, [odd], files).invalid).toEqual([
            'oploc1,guilddoor (quests/test.rs2:2): the scan proposes gate, cross [["skill:cooking:32"]]: match it, or say in why what the scan misses',
        ]);
        expect(reviewGates(candidates, [{ ...odd, why: 'a test' }], files).invalid).toEqual([]);
        // The side counts too.
        expect(
            reviewGates(candidates, [gate('oploc1,hatdoor', [['item:chefs_hat:worn']])], files).invalid,
        ).toHaveLength(1);
    });

    test('oneWay: needs from, and no move the scan finds from off that side', () => {
        // The crumbly wall refuses a player east of it; the west wall lets one west of it through free.
        const review = reviewGates(
            candidates,
            [
                gate('oploc1,crumblywall', [['skill:agility:5']], { from: 'west', oneWay: true }),
                gate('oploc1,westwall', [['skill:agility:5']], { from: 'east', oneWay: true }),
                gate('oploc1,guilddoor', [['skill:cooking:32']], { oneWay: true }),
            ],
            files,
        );
        expect(review.invalid).toEqual([
            'oploc1,westwall (quests/test.rs2:2): oneWay, but the scan moves cross from off east: [] on west',
            'oploc1,guilddoor (quests/test.rs2:2): oneWay needs from',
        ]);
    });

    test('a rejection needs its reason, and no requirements; a gate needs a set, canonical sets and a real source line', () => {
        const review = reviewGates(
            candidates,
            [
                { trigger: 'oploc1,sidecave', kind: 'side-effect', source },
                { trigger: 'oploc1,blockdoor', kind: 'temporary-block', source, why: 'x', requires: [['members']] },
                gate('oploc1,tollgate', [['quest:cook', 'coins:10']], { why: 'unsorted' }),
                gate('oploc1,membergate', [['members']], { source: 'quests/test.rs2:999' }),
                gate('oploc1,keydoor', [['item:brasskey:held']], { source: 'quests/test.rs2' }),
                gate('oploc1,completedoor', []),
            ],
            files,
        );
        expect(review.invalid).toEqual([
            'oploc1,sidecave (quests/test.rs2:2): a side-effect needs its reason in why',
            'oploc1,blockdoor (quests/test.rs2:2): a temporary-block has no requires, from, oneWay, to, notes, byConfig, stages, at or choices',
            'oploc1,tollgate (quests/test.rs2:2): write requires as [["coins:10","quest:cook"]]',
            'oploc1,membergate (quests/test.rs2:999): source quests/test.rs2:999 is not a line of code',
            'oploc1,keydoor (quests/test.rs2): source quests/test.rs2 is not file:line',
            'oploc1,completedoor (quests/test.rs2:2): a gate needs its requirement sets',
        ]);
    });
});

describe('scanGates: a script the trigger queues', () => {
    const PASS = `[oploc1,passgate]
if (coordz(coord) <= coordz(loc_coord)) {
    p_telejump(movecoord(coord, 0, 0, 3));
    return;
}
if (inv_total(inv, ticket) < 1) {
    return;
}
def_int $choice = ~p_choice2_header("Yes, let me through.", 1, "No.", 2, "Go in?");
if ($choice = 2) {
    return;
}
inv_del(inv, ticket, 1);
queue(passgate_enter, 0, 0);

[queue,passgate_enter]
mes("You go through the gate.");
p_teleport(0_50_50_30_12);
p_telejump(movecoord(coord, 0, 0, -3));

[oploc1,slowgate]
if (stat(agility) < 5) {
    return;
}
queue(passgate_enter, 2, 0);

[oploc1,weakgate]
if (stat(agility) < 5) {
    return;
}
weakqueue*(passgate_enter, 0)(0);

[oploc1,deathpit]
if (stat(agility) < 5) {
    return;
}
queue(player_death, 0, 0);

[oploc1,otherplayer]
if (stat(agility) < 5) {
    return;
}
.queue(passgate_enter, 0, 0);
`;
    // A death respawns the player: not passage (gate-walker.ts INCIDENTAL).
    const DEATH = '[queue,player_death]\np_teleport(0_50_50_9_9);\n';
    const input: GateScanInput = {
        ...INPUT,
        triggers: parseTriggers('quests/pass.rs2', PASS),
        callables: [],
        queues: [...parseQueues('quests/pass.rs2', PASS), ...parseQueues('player/scripts/death.rs2', DEATH)],
        names: new Set(['ticket']),
    };
    const [pass] = scanGates(input);
    const scan = scanTrigger(input);
    const trigger = (target: string) => input.triggers.find(t => t.target === target)!;

    test("its moves are the trigger's, under the conditions before the queue and with the obj taken before it consumed", () => {
        expect(pass!.trigger).toBe('oploc1,passgate');
        expect(pass!.kind).toBe('gate');
        // The step from the queued literal crosses; the way out from the south is free.
        const cross = pass!.moves.find(m => m.to === CROSS)!;
        expect(cross.options).toEqual([
            { requires: [], sides: ['south'] },
            { requires: ['consume:ticket:1'], sides: ['north'] },
        ]);
        expect(gatedSets(cross)).toEqual([['consume:ticket:1']]);
        expect(pass!.moves.find(m => m.to === '0_50_50_30_12')?.options).toEqual([
            { requires: ['consume:ticket:1'], sides: ['north'] },
        ]);
    });

    test("a death queued is no passage, nor is another player's queue (`.queue`)", () => {
        expect(scan(trigger('deathpit'))).toBeNull();
        expect(scan(trigger('otherplayer'))).toBeNull();
    });

    const files = new Map([['quests/pass.rs2', PASS]]);
    const entry = (choices: string[]): CuratedGate => ({
        trigger: 'oploc1,passgate',
        kind: 'gate',
        requires: [['consume:ticket:1']],
        from: 'north',
        choices,
        source: 'quests/pass.rs2:5',
        why: 'a test',
        scan: proposalDigest(pass!),
    });

    test("a choice the gate entry names is an option a dialogue in the trigger's file offers", () => {
        expect(reviewGates([pass!], [entry(['Yes, let me through.'])], files).invalid).toEqual([]);
        // Not a string the file writes; a message it shows; the dialogue's header, which is no option.
        for (const choice of ['Yes please.', 'You go through the gate.', 'Go in?'])
            expect(reviewGates([pass!], [entry([choice])], files).invalid).toEqual([
                `oploc1,passgate (quests/pass.rs2:5): choice ${JSON.stringify(choice)} is not an option a dialogue in quests/pass.rs2 offers`,
            ]);
        expect(reviewGates([pass!], [entry([])], files).invalid).toEqual([
            'oploc1,passgate (quests/pass.rs2:5): choices is empty',
        ]);
    });

    test('a moving script queued with a delay, or on the weak queue, is reported: the scan runs it as if at once', () => {
        expect(untimedQueues(input)).toEqual([
            '`queue(passgate_enter, 2)` (quests/pass.rs2:25)',
            '`weakqueue(passgate_enter, 0)` (quests/pass.rs2:31)',
        ]);
    });

    test("placed, the row's act is the trigger's op on its loc, then the choices", () => {
        const { gates } = placeGates({
            curated: [entry(['Yes, let me through.'])],
            candidates: [pass!],
            triggers: input.triggers,
            locConfigs: parseConfigs('[passgate]\nop1=Go-through'),
            locs: [{ config: 'passgate', tile: at(100, 100), shape: 10, rotation: 0 }],
            quests: QUEST_TABLE,
            constants,
        });
        expect(gates.map(g => g.act)).toEqual([
            { kind: 'loc-op', loc: 'passgate', op: 1, choices: ['Yes, let me through.'] },
        ]);
    });
});

/** The side-effect entry for oploc1,sidecave, a curated override. */
const sideEffect = (more: Partial<CuratedGate> = {}): CuratedGate => ({
    trigger: 'oploc1,sidecave',
    kind: 'side-effect',
    source,
    why: 'the check only advances the quest',
    ...more,
});

describe('reviewGates: the scan digest an override pins', () => {
    const files = new Map(FILES);
    const digest = proposalDigest(scanned('oploc1,sidecave'));

    test('the digest of the proposal it was read against passes', () =>
        expect(reviewGates(candidates, [sideEffect({ scan: digest })], files)).toMatchObject({
            drifted: [],
            invalid: [],
        }));

    test('no digest, or the digest of a proposal that has since changed: drifted, naming the one to write', () => {
        const text = proposalText(scanned('oploc1,sidecave'));
        expect(JSON.parse(text)[0]).toBe('side-effect');
        expect(reviewGates(candidates, [sideEffect()], files).drifted).toEqual([
            `oploc1,sidecave (quests/test.rs2:2): no scan digest; read the trigger again and write scan: '${digest}' (${text})`,
        ]);
        expect(reviewGates(candidates, [sideEffect({ scan: '00000000' })], files).drifted).toEqual([
            `oploc1,sidecave (quests/test.rs2:2): the scan's proposal changed from 00000000; read the trigger again and write scan: '${digest}' (${text})`,
        ]);
    });

    test('a gate with a why pins one too; a gate that matches the scan has none', () => {
        const odd = gate('oploc1,guilddoor', [['skill:cooking:40']], { why: 'a test' });
        expect(reviewGates(candidates, [odd], files).drifted).toHaveLength(1);
        const plain = gate('oploc1,guilddoor', [['skill:cooking:32']], { scan: digest });
        expect(reviewGates(candidates, [plain], files).invalid).toEqual([
            'oploc1,guilddoor (quests/test.rs2:2): scan pins an override: a gate that matches the scan has none',
        ]);
    });

    test('an empty why is refused', () =>
        expect(reviewGates(candidates, [sideEffect({ why: '  ', scan: digest })], files).invalid).toEqual([
            'oploc1,sidecave (quests/test.rs2:2): why is empty',
            'oploc1,sidecave (quests/test.rs2:2): a side-effect needs its reason in why',
        ]));

    test('the digest leaves out script lines, so an edit that only shifts lines keeps it', () => {
        const c = scanned('oploc1,mapcave');
        const shifted = { ...c, unread: c.unread.map(u => u.replace(/:\d+\)$/, ':999)')) };
        expect(proposalDigest(shifted)).toBe(proposalDigest(c));
        expect(proposalDigest({ ...c, unread: [] })).not.toBe(proposalDigest(c));
        // An other:<text> the scan proposes cites its line too.
        const gang = scanned('oploc1,gangdoor');
        const moved = {
            ...gang,
            moves: gang.moves.map(m => ({
                ...m,
                options: m.options.map(o => ({ ...o, requires: o.requires.map(r => r.replace(/:\d+\)$/, ':999)')) })),
            })),
        };
        expect(proposalDigest(moved)).toBe(proposalDigest(gang));
    });
});

describe('placeGates', () => {
    // A category trigger covers its configs but one with a trigger of its own (as the engine runs it).
    const CATEGORY = `[oploc1,_tolldoor]
if (inv_total(inv, coins) < 10) {
    return;
}
inv_del(inv, coins, 10);
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);

[oploc1,tolldoor_b]
~open_and_close_door(next, ~check_axis(coord, loc_coord, loc_angle), false);
`;
    const triggers = [...INPUT.triggers, ...parseTriggers('quests/category.rs2', CATEGORY)];
    const scan = scanGates({ ...INPUT, triggers, callables: INPUT.callables });
    const locConfigs = parseConfigs(
        [
            '[tolldoor_a]\ncategory=tolldoor',
            '[tolldoor_b]\ncategory=tolldoor',
            '[tolldoor_c]\ncategory=tolldoor\nwidth=2',
            '[stagedoor]',
            '[shed]',
            '[windowdoor]',
        ].join('\n'),
    );
    const locs = [
        { config: 'tolldoor_a', tile: at(3268, 3227), shape: 0, rotation: 0 },
        { config: 'tolldoor_b', tile: at(3268, 3228), shape: 0, rotation: 0 },
        { config: 'tolldoor_c', tile: at(3268, 3229), shape: 0, rotation: 1 },
        { config: 'stagedoor', tile: at(3200, 3200), shape: 0, rotation: 2 },
        { config: 'shed', tile: at(3201, 3201), shape: 0, rotation: 3 },
        { config: 'windowdoor', tile: at(3202, 3202), shape: 0, rotation: 0 },
    ];
    const place = (curated: CuratedGate[]) =>
        placeGates({ curated, candidates: scan, triggers, locConfigs, locs, quests: QUEST_TABLE, constants });

    test("each placed loc of a gate's configs, with its tile, shape, angle and size", () => {
        const { gates, unplaced } = place([
            { trigger: 'oploc1,_tolldoor', kind: 'gate', requires: [['coins:10']], source: 'quests/category.rs2:2' },
        ]);
        expect(unplaced).toEqual([]);
        expect(gates).toEqual([
            {
                trigger: 'oploc1,_tolldoor',
                kind: 'gate',
                loc: 'tolldoor_a',
                tile: at(3268, 3227),
                shape: 0,
                angle: 0,
                requires: [['coins:10']],
                source: 'quests/category.rs2:2',
            },
            {
                trigger: 'oploc1,_tolldoor',
                kind: 'gate',
                loc: 'tolldoor_c',
                tile: at(3268, 3229),
                shape: 0,
                angle: 1,
                width: 2,
                length: 1,
                requires: [['coins:10']],
                source: 'quests/category.rs2:2',
            },
        ]);
    });

    test('byConfig: a config with its own sets, and one whose locs pass free', () => {
        const { gates } = place([
            {
                trigger: 'oploc1,_tolldoor',
                kind: 'gate',
                requires: [['coins:10']],
                source: 'quests/category.rs2:2',
                why: 'a test',
                byConfig: { tolldoor_a: [], tolldoor_c: [['coins:20']] },
            },
        ]);
        expect(gates.map(g => [g.loc, g.requires])).toEqual([['tolldoor_c', [['coins:20']]]]);
    });

    test('a one-way side is written with its side', () => {
        const { gates } = place([
            {
                trigger: 'oploc1,_tolldoor',
                kind: 'gate',
                requires: [['coins:10']],
                from: 'west',
                oneWay: true,
                source: 'quests/category.rs2:2',
            },
        ]);
        expect(gates.map(g => [g.loc, g.from, g.oneWay])).toEqual([
            ['tolldoor_a', 'west', true],
            ['tolldoor_c', 'west', true],
        ]);
    });

    test('at: only the locs on those tiles are gates', () => {
        const { gates } = place([
            {
                trigger: 'oploc1,_tolldoor',
                kind: 'gate',
                requires: [['coins:10']],
                source: 'quests/category.rs2:2',
                why: 'a test',
                at: ['0_51_50_4_27'],
            },
        ]);
        expect(gates.map(g => [g.loc, g.tile])).toEqual([['tolldoor_a', at(3268, 3227)]]);
    });

    test('a jump by loc tile, a quest window with no sets, and the stage names the quest table gets', () => {
        const { gates, stages, unnamed } = place([
            { trigger: 'oploc1,stagedoor', kind: 'gate', requires: [['quest:cook>=1']], source, from: 'loc' },
            {
                trigger: 'oploc1,shed',
                kind: 'gate',
                requires: [['item:staff:worn', 'members']],
                source,
                from: 'far',
                to: { '0_50_50_1_1': '0_50_149_20_56' },
            },
            { trigger: 'oploc1,windowdoor', kind: 'quest-window', source, why: 'open only at ^cook_started' },
        ]);
        expect(unnamed).toEqual([]);
        expect(stages).toEqual(new Map([['cook', new Map([['^cook_started', 1]])]]));
        expect(gates.map(g => [g.loc, g.kind, g.requires, g.from, g.to, g.notes])).toEqual([
            ['stagedoor', 'gate', [['quest:cook>=1']], 'loc', undefined, undefined],
            ['shed', 'gate', [['item:staff:worn', 'members']], 'far', at(3220, 9592), undefined],
            ['windowdoor', 'quest-window', [], undefined, undefined, 'open only at ^cook_started'],
        ]);
    });

    test('a stage no constant names, a curated name that does not hold it, and a loc with no landing fail', () => {
        const { unnamed, unplaced } = place([
            { trigger: 'oploc1,stagedoor', kind: 'gate', requires: [['quest:cook>=2']], source, why: 'a test' },
            {
                trigger: 'oploc1,completedoor',
                kind: 'gate',
                requires: [['quest:cook>=1']],
                source,
                why: 'a test',
                stages: { 'quest:cook>=1': '^cook_complete' },
            },
            {
                trigger: 'oploc1,shed',
                kind: 'gate',
                requires: [['members']],
                source,
                why: 'a test',
                to: { '0_1_1_1_1': '0_50_149_20_56' },
            },
        ]);
        expect(unnamed).toEqual([
            'oploc1,stagedoor (quests/test.rs2:2): quest:cook>=2',
            'oploc1,completedoor (quests/test.rs2:2): quest:cook>=1 (^cook_complete does not hold it)',
        ]);
        expect(
            place([
                {
                    trigger: 'oploc1,stagedoor',
                    kind: 'gate',
                    requires: [['quest:cook>=2'], ['quest:cook>=3']],
                    source,
                    why: 'a test',
                    stages: { 'quest:cook>=2': '^cook_started+1', 'quest:cook>=3': '3' },
                },
            ]).unnamed,
        ).toEqual([]);
        expect(
            place([
                {
                    trigger: 'oploc1,stagedoor',
                    kind: 'gate',
                    requires: [['quest:cook>=2']],
                    source,
                    why: 'a test',
                    stages: { 'quest:cook>=2': '3' },
                },
            ]).unnamed,
        ).toEqual(['oploc1,stagedoor (quests/test.rs2:2): quest:cook>=2 (3 does not hold it)']);
        expect(unplaced).toEqual([
            // completedoor has no placed loc here at all.
            'oploc1,completedoor (quests/test.rs2:2)',
            'oploc1,shed (quests/test.rs2:2): no landing in to for the loc at 0_50_50_1_1',
            'oploc1,shed (quests/test.rs2:2)',
        ]);
    });
});
