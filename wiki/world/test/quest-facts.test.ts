// The quest-facts reader (quest-facts/): on small scripts, and on three real quests read by hand against their scripts.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ROOT } from '../paths';
import { readJournal } from '../quest-facts/journal';
import { questFactsOf, readContent } from '../quest-facts/load';
import { journalText, readStage, sameText } from '../quest-facts/match';
import { Scripts } from '../quest-facts/scripts';
import { QuestReader, type Content } from '../quest-facts/steps';
import type { QuestFacts } from '../quest-facts/types';
import type { Quest, World } from '../types';

const QUEST = { id: 'q', name: 'Q', varp: 'q', complete: 3 } as unknown as Quest;
const OBJS = ['key', 'gem', 'sword'];
const SCRIPT_OF = new WeakMap<Content, [string, string][]>();
/** Content of one script file, with `^started` 1, `^met` 2, `^done` 3 and a few npcs, locs and objs. */
function content(script: string): Content {
    const files: [string, string][] = [['quests/quest_q/scripts/q.rs2', script]];
    const c: Content = {
        scripts: new Scripts(files),
        names: {
            runtime: new Set(['coord', 'npc_type', 'loc_type', 'last_useitem', 'npc_coord', 'loc_coord', 'random']),
            constants: new Map([
                ['^started', { value: '1' }],
                ['^met', { value: '2' }],
                ['^done', { value: '3' }],
            ]),
        } as unknown as Content['names'],
        quests: [QUEST],
        loadoutProcs: {},
        tools: new Map(),
        config: (kind, name): Record<string, string[]> | undefined =>
            kind === 'obj' && name === 'coins'
                ? { name: [name], stackable: ['yes'] }
                : kind === 'obj' && [...OBJS, 'talisman', 'bread'].includes(name)
                  ? { name: [name] }
                  : kind === 'npc' && ['bob', 'ogre'].includes(name)
                    ? { name: [name], op1: ['Talk-to'] }
                    : undefined,
        placed: new Set(['bob']),
        vars: new Set(['q', 'q_bits']),
        ownVars: new Map([['quests/quest_q', ['q', 'q_bits']]]),
        questObjs: new Set(OBJS),
    };
    SCRIPT_OF.set(c, files);
    return c;
}
const read = (script: string) => {
    const reader = new QuestReader(content(script), QUEST);
    return { ...reader.steps(), stages: reader.stages, reader };
};

const journal = (script: string) => {
    const c = content(script);
    return readJournal(c, 'q', new QuestReader(c, QUEST).track, [0, 1, 2, 3]).journal!;
};

describe('steps', () => {
    test('the answers, items and stages of a dialogue', () => {
        const { steps, notRead } = read(`
[opnpc1,bob]
if (%q = 0) {
    ~chatnpc("Hello.");
    def_int $c = ~p_choice2("Help you?", 1, "Bye.", 2);
    if ($c = 1) {
        %q = ^started;
        inv_add(inv, key, 1);
    }
} else if (%q = ^started & inv_total(inv, gem) >= 2) {
    inv_del(inv, gem, 2);
    %q = ^done;
}
`);
        expect(notRead).toEqual([]);
        expect(Object.keys(steps)).toEqual(['started/bob', 'done/bob']);
        expect(steps['started/bob']).toMatchObject({
            from: [0],
            to: 1,
            act: { k: 'npc', npc: 'bob', op: 1, opName: 'Talk-to' },
            say: ['Help you?'],
            does: { gives: { key: 1 } },
            npc: { placed: true },
            src: 'quests/quest_q/scripts/q.rs2:7',
        });
        expect(steps['done/bob']).toMatchObject({
            from: [1],
            to: 3,
            say: [],
            needs: { held: { gem: 2 } },
            does: { takes: { gem: 2 } },
        });
    });
    test('a jump, a queued write, and a kill whose npc another act adds', () => {
        const { steps } = read(`
[oploc1,chest]
if (%q = ^started) npc_add(0_50_50_10_10, ogre, 100);
[ai_queue3,ogre]
if (%q = ^started) @won;
[label,won]
queue(finish, 2);
[queue,finish]
%q = ^done;
[opnpc1,bob]
%q = ^started;
`);
        const kill = steps['done/kill_ogre']!;
        expect(kill).toMatchObject({ from: [1], to: 3, act: { k: 'kill', npc: 'ogre' }, later: true });
        expect(kill.npc).toMatchObject({ placed: false, raisedBy: [{ act: { k: 'loc', loc: 'chest' }, ticks: 100 }] });
    });
    test('a loop in a dialogue costs one pass, and only the shortest answers are listed', () => {
        const { steps } = read(`
[opnpc1,bob] @ask;
[label,ask]
def_int $c = ~p_choice2("Tell me more.", 1, "I'll do it.", 2);
if ($c = 1) @ask;
%q = ^started;
`);
        expect(steps['started/bob']!.say).toEqual(["I'll do it."]);
    });
    test('a write no trigger reaches is listed as not read', () => {
        const { notRead } = read(`
[opnpc1,bob] if (%q = 0) %q = ^started;
[label,nobody_jumps_here] %q = ^done;
`);
        expect(notRead).toHaveLength(1);
        expect(notRead[0]).toMatchObject({ what: 'write', src: 'quests/quest_q/scripts/q.rs2:3' });
    });
    test('a stage that counts up stops at the last the scripts name', () => {
        const { steps } = read(`
[opnpc1,bob] if (%q < ^done) %q = add(%q, 1);
`);
        expect(Object.values(steps).map(s => [s.from, s.to])).toEqual([
            [[0], 1],
            [[1], 2],
            [[2], 3],
        ]);
    });
    test('a hand-in that loops while the items last repeats', () => {
        const { steps } = read(`
[opnpc1,bob]
def_int $n = inv_total(inv, gem);
while ($n > 0) {
    inv_del(inv, gem, 1);
    if (%q < ^done) %q = add(%q, 1);
    $n = sub($n, 1);
}
`);
        expect(Object.values(steps).map(s => [s.from, s.to, s.repeats])).toContainEqual([[0], 1, true]);
    });
    test('where a quest item comes from', () => {
        const { reader } = read(`
[opnpc1,bob] if (%q = 0 & inv_total(inv, key) > 0) %q = ^started;
[oploc1,chest] if (inv_total(inv, key) = 0) inv_add(inv, key, 1);
`);
        expect(reader.sources(['key']).key).toMatchObject([
            { act: { k: 'loc', loc: 'chest', op: 1 }, n: 1, needs: { lacks: { held: ['key'] } } },
        ]);
    });
});

describe('sources and spawns', () => {
    test('a way of its own is not crowded out by the variants of a plainer one', () => {
        const takes = [1, 2, 3, 4, 5, 6].map(n => `if ($c = ${n}) inv_del(inv, gem, ${n});`).join('\n');
        const options = [1, 2, 3, 4, 5].map(n => `"${n}", ${n}`).join(', ');
        const { reader } = read(`
[opnpc1,bob]
def_int $c = ~p_choice5(${options});
${takes}
inv_add(inv, key, 1);
[oploc1,chest]
if (%q = ^met & inv_total(inv, sword) > 0 & inv_total(inv, gem) > 0 & %q_bits = 3) inv_add(inv, key, 1);
`);
        const sources = reader.sources(['key']).key!;
        expect(sources).toHaveLength(5);
        expect(sources.map(s => s.act.k)).toContain('loc');
    });
    test("an obj of no quest's own that the steps hand out and take back has its sources", () => {
        const { reader } = read(`
[opnpc1,bob]
if (%q = 0) {
    %q = ^started;
    inv_add(inv, talisman, 1);
    inv_add(inv, coins, 5);
    inv_add(inv, bread, 1);
} else if (%q = ^started & inv_total(inv, talisman) = 0) {
    inv_add(inv, talisman, 1);
}
[opnpc1,ogre]
if (%q = ^started & inv_total(inv, talisman) > 0 & inv_total(inv, coins) > 0) {
    inv_del(inv, talisman, 1);
    inv_del(inv, coins, 5);
    %q = ^done;
}
`);
        const sources = reader.sources([]);
        // Coins stack, and nothing asks for the bread.
        expect(Object.keys(sources)).toEqual(['talisman']);
        expect(sources.talisman).toContainEqual(
            expect.objectContaining({ from: [1], needs: { lacks: { held: ['talisman'] } } }),
        );
    });
    test("the errand's own way to a handed obj is not crowded out by ways in other scripts", () => {
        const drops = [1, 2, 3, 4, 5, 6].map(
            n => `[oploc${n > 5 ? 1 : n},${n > 5 ? 'crate' : 'chest'}]\ninv_add(inv, talisman, 1);`,
        );
        const c = content(`
[opnpc1,bob]
if (%q = 0) {
    %q = ^started;
    inv_add(inv, talisman, 1);
} else if (%q = ^started & inv_total(inv, talisman) = 0 & %q_bits = 3) {
    inv_add(inv, talisman, 1);
} else if (%q = ^started & inv_total(inv, talisman) > 0) {
    inv_del(inv, talisman, 1);
    %q = ^done;
}
`);
        const reader = new QuestReader(
            { ...c, scripts: new Scripts([...SCRIPT_OF.get(c)!, ['drops.rs2', drops.join('\n')]]) },
            QUEST,
        );
        reader.steps();
        const ways = reader.sources([]).talisman!;
        expect(ways).toHaveLength(5);
        expect(
            ways
                .filter(w => w.src.startsWith('quests/'))
                .map(w => w.from[0])
                .sort(),
        ).toEqual([0, 1]);
    });
    test("a flag that only an item's source asks about is read", () => {
        const f = questFactsOf(
            content(`
[opnpc1,bob] if (%q = 0 & inv_total(inv, key) > 0) %q = ^started;
[oploc1,chest] if (testbit(%q_bits, 1) = 1) inv_add(inv, key, 1);
[opnpc1,ogre] %q_bits = setbit(%q_bits, 1);
`),
            QUEST,
        );
        expect(f.items.key).toMatchObject([{ needs: { other: ['testbit(%q_bits, 1) = 1'] } }]);
        expect(Object.keys(f.flags)).toEqual(['q_bits/ogre']);
    });
    test('an npc is looked for at every stage, not only the stages that need it', () => {
        const { steps } = read(`
[oploc1,chest] npc_add(0_50_50_10_10, ogre, 100);
[ai_queue3,ogre] if (%q = ^started) %q = ^done;
[opnpc1,bob] %q = ^started;
`);
        expect(steps['done/kill_ogre']!.npc!.raisedBy![0]!.from).toEqual([0, 1, 3]);
    });
});

describe('journal', () => {
    test('pages by stage, lines that depend on an item, and stages that read alike', () => {
        const j = journal(`
[if_button,questlist:q]
def_string $text;
if (%q = 0) {
    $text = "@dbl@Start with @dre@Bob|at home.";
} else if (%q < ^done) {
    $text = "@str@I met Bob.|";
    if (inv_total(inv, gem) > 0) $text = append($text, "I have the gem.");
    else $text = append($text, "I need a gem.");
} else {
    $text = "QUEST COMPLETE!";
}
~quest_journal("The Quest", $text);
`);
        expect(j.title).toBe('The Quest');
        expect(j.alike).toEqual([[1, 2]]);
        expect(readStage(j, 'Start with Bob at home.')).toEqual({ stages: [0], flags: [] });
        expect(readStage(j, 'I met Bob. I have the gem.')).toEqual({
            stages: [1, 2],
            flags: ['inv_total(inv, gem) >= 1'],
        });
        expect(readStage(j, 'QUEST COMPLETE!').stages).toEqual([3]);
        expect(readStage(j, 'I met Bob. And someone else.').stages).toEqual([]);
        expect(readStage(j, '').stages).toEqual([]);
        expect(readStage({ pages: j.pages, unread: [2] }, 'QUEST COMPLETE!').stages).toEqual([2, 3]);
        expect(readStage({ pages: j.pages, unread: [2] }, 'Something else.').stages).toEqual([]);
    });
    test('a line printed twice is listed twice', () => {
        const j = journal(`
[if_button,questlist:q]
def_string $text = "Weapons:|";
if (inv_total(inv, sword) > 0) $text = append($text, "Held.|");
if (inv_total(inv, gem) > 0) $text = append($text, "Held.|");
~quest_journal("The Quest", $text);
`);
        for (const text of ['Weapons:', 'Weapons: Held.', 'Weapons: Held. Held.'])
            expect(readStage(j, text).stages).toEqual([0, 1, 2, 3]);
        expect(readStage(j, 'Weapons: Held. Held. Held.').stages).toEqual([]);
    });
});

describe('text matching', () => {
    test('colour tags, line breaks and computed values', () => {
        expect(journalText('@dbl@Speak to @dre@Bob|  now')).toBe('Speak to Bob now');
        expect(sameText('Bring {5 - %n} logs.', 'Bring 3 logs.')).toBe(true);
        expect(sameText('Bring {5 - %n} logs.', 'Bring logs.')).toBe(false);
        expect(sameText('Yes.', 'Yes. Please.')).toBe(false);
    });
    test('a number in front takes only its digits, a value at the end all of them', () => {
        const page = { stages: [1], lines: ['{tostring(5 - %n)} raw chickens', 'Bring the cook'] };
        expect(readStage({ pages: [page] }, 'Bring the cook 3 raw chickens').stages).toEqual([1]);
        expect(sameText('You need {n}', 'You need 12')).toBe(true);
        expect(sameText('{~name}', 'Sigmund')).toBe(true);
    });
    test('an optional line that shares words with two others does not hide them', () => {
        const page = {
            stages: [4],
            lines: ['I have a certificate.'],
            sometimes: [
                'take my certificate to the King',
                'to collect my reward',
                'to the King to collect my reward',
            ].map(line => ({ line })),
        };
        const seen = (text: string) => readStage({ pages: [page] }, text).stages;
        expect(seen('I have a certificate. take my certificate to the King to collect my reward')).toEqual([4]);
        expect(seen('I have a certificate. to the King to collect my reward')).toEqual([4]);
        expect(seen('I have a certificate. take my certificate to the Queen to collect my reward')).toEqual([]);
    });
    test('a name alone on the last line', () => {
        const page = { stages: [5], lines: ['They gave me a name:', '{~name}'] };
        expect(readStage({ pages: [page] }, 'They gave me a name: Lothar').stages).toEqual([5]);
    });
    test('a value never reaches over a line already taken', () => {
        const page = { stages: [1], lines: ['Start {x} end', 'a longer line in the middle'] };
        expect(readStage({ pages: [page] }, 'Start a longer line in the middle end').stages).toEqual([]);
    });
});

const journalOf = (id: string) =>
    (JSON.parse(readFileSync(join(ROOT, `wiki/quest-facts/${id}.json`), 'utf8')) as QuestFacts).journal!;
/** A stage's page with every line it always prints and the `extra` ones, numbers for the computed values. */
const printed = (id: string, stage: number, extra: (line: string) => boolean = () => false) => {
    const page = journalOf(id).pages.find(p => p.stages.includes(stage))!;
    const lines = [...page.lines, ...(page.sometimes ?? []).map(s => s.line).filter(extra)];
    return lines.join(' ').replace(/\{tostring\([^{}]*\}/g, '2');
};

/** On the generated files: texts as the game prints them, from the journal scripts. */
describe('generated journals', () => {
    test("Eadgar's count of chickens and grain", () => {
        const text = printed('eadgar', 70, l => l.startsWith('{'));
        expect(text).toContain('2 raw chickens');
        expect(readStage(journalOf('eadgar'), text).stages).toContain(70);
    });
    test('Shield of Arrav weapons', () => {
        const text = printed('routequest', 5, l => l.startsWith('{'));
        expect(text).toContain('2 x Steel sword');
        expect(readStage(journalOf('routequest'), text).stages).toContain(5);
    });
    test('the new name at the end of the Fremennik Trials', () => {
        const text = printed('viking', 10).replace(/\{~get_viking_name\}/, 'Lothar');
        expect(text).toEndWith('new name: Lothar');
        expect(readStage(journalOf('viking'), text).stages).toContain(10);
    });
    // Its last line ends as the two that say the same with two certificates do.
    test('Shield of Arrav with one certificate, in the Black Arm Gang', () => {
        const one =
            /^(With the help of a Fellow Adventurer, I was able to obtain|two Phoenix Crossbows. I gave them|allowed me to join|I searched the Black Arm|what seemed to be half|Fellow Adventurer also found|me. We took them both|Museum who confirmed they were genuine.|The Curator gave us a|take my Certificate to King Roald in Varrock Palace|to collect my reward)/;
        const page = journalOf('blackarmgang').pages.find(p => p.stages.includes(3))!;
        const text = [...page.lines, ...page.sometimes!.map(s => s.line).filter(l => one.test(l))].join(' ');
        expect(text).toMatch(/gave us a Certificate each.* to collect my reward/);
        expect(readStage(journalOf('blackarmgang'), text).stages).toEqual([3]);
    });
    test('Dragon Slayer map pieces, ahead of the line about the shield', () => {
        const pieces =
            "I found the piece of the map that was hidden in Melzar's Maze. One-third of the map is in a cave.";
        const text = printed('dragon', 2).concat(
            ' To defeat the dragon I will need to find a map to Crandor, a ship, a captain to take me there and some kind',
            ` of protection against the dragon's breath. ${pieces} The Duke of Lumbridge gave me an anti-dragonbreath`,
            ' shield. I should see if there is a ship for sale in Port Sarim.',
        );
        expect(readStage(journalOf('dragon'), text).stages).toContain(2);
    });
});

/** Read by hand against server/content/scripts on 2026-12-23. */
describe('real quests', () => {
    const world = JSON.parse(readFileSync(join(ROOT, 'wiki/world.json'), 'utf8')) as World;
    const c = readContent(world.quests, new Set(world.npcSpawns.map(n => n.config)));
    // Read here, not in a beforeAll: that has 5 s, too few on a busy machine.
    const facts = new Map(
        world.quests
            .filter(q => ['zanaris', 'grail', 'druid'].includes(q.id))
            .map((q): [string, QuestFacts] => [q.id, questFactsOf(c, q)]),
    );
    const moves = (id: string) => [
        ...new Set(
            Object.entries(facts.get(id)!.steps).map(([k, s]) => `${s.from.join('/')}>${s.to} ${k.split('/')[1]}`),
        ),
    ];

    test('nothing is left unread, and every stage has its own journal text', () => {
        for (const f of facts.values()) {
            expect(f.notRead).toEqual([]);
            expect(f.journal!.alike).toEqual([]);
            for (const s of Object.values(f.steps)) expect(s.src).toMatch(/^[a-z_ /]+\.rs2:\d+$/);
        }
    });
    test('Lost City', () => {
        expect(Object.values(facts.get('zanaris')!.stages)).toEqual([0, 1, 2, 3, 4, 5, 6]);
        expect(Object.values(facts.get('zanaris')!.steps).map(s => [s.from, s.to])).toEqual([
            [[0], 1],
            [[1], 2],
            [[2], 3],
            [[3], 4],
            [[4], 5],
            [[5], 6],
        ]);
    });
    test('Druidic Ritual', () => {
        expect(moves('druid')).toEqual(['0>1 kaqemeex', '1>2 sanfew', '1>2 sanfew#2', '2>3 sanfew', '3>4 kaqemeex']);
        const { steps, items } = facts.get('druid')!;
        expect(steps['druid_started/kaqemeex']!.say).toEqual(["I'm in search of a quest.", 'Ok, I will try and help.']);
        expect(Object.keys(steps['druid_given_ingredients/sanfew']!.does.takes!)).toHaveLength(4);
        expect(items.enchanted_beef).toMatchObject([
            { from: [2], act: { k: 'use', items: ['raw_beef'], on: { loc: 'cauldron_of_thunder' } } },
        ]);
    });
    test('Holy Grail', () => {
        const { steps } = facts.get('grail')!;
        // The Fisher King moves the quest from any stage before his own, so dying to the titan (stage 7) is no need.
        expect(steps['grail_finding_percival/fisher_king']).toMatchObject({ from: [0, 2, 3, 4, 7], to: 8 });
        expect(steps['grail_failed_defeat_titan/kill_black_knight_titan']!.needs.lacks).toEqual({
            worn: ['excalibur'],
        });
        expect(steps['grail_complete/king_arthur']).toMatchObject({ from: [9], does: { takes: { holy_grail: 1 } } });
        expect(steps['grail_given_whistle/sir_percival']).toMatchObject({
            say: ['Come with me, I shall make you a king.'],
            or: { 0: ['Your father wishes to speak to you.'] },
            does: { takes: { magic_whistle: 1 } },
        });
    });
});
