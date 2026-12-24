// The server's XP rate read off a route's first drops (lib/xp-rate.ts).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BotWorldState } from '../../../sdk/types';
import { REPO_ROOT } from '../../lib/env';
import { BURIED, GAINED, POCKETS, readings, REWARDS, WRONG_DROPS, xpRateWatch } from '../../lib/xp-rate';
import { world, type World } from '../world';

const base = (tick: number) =>
    ['Woodcutting', 'Mining', 'Fishing', 'Prayer', 'Attack', 'Strength', 'Thieving', 'Slayer']
        .reduce((w, k) => w.skill(k, 50, 1000), world())
        .tick(tick);
/** The state before an action and the one after it, `skill` up by `gained`. */
const drop = (skill: string, gained: number, before: (w: World) => World, after: (w: World) => World, tick = 100) => [
    before(base(tick)).build(),
    after(base(tick + 1).skill(skill, 50, 1000 + gained)).build(),
];
const same = (w: World) => w;
const log = (gained: number) => drop('Woodcutting', gained, same, w => w.inv('Logs'));
const pocket = (gained: number, whose = "knight's") =>
    drop('Thieving', gained, same, w => w.message(`You pick the ${whose} pocket.`));
const kill = (gained: number) => drop('Slayer', gained, same, w => w.npcBeside('Banshee', { hp: 0, maxHp: 22 }));
const ghost = (gained: number) =>
    drop(
        'Prayer',
        gained,
        w => w.quests({ priest: 'started' }),
        w => w.quests({ priest: 'done' }),
    );

const watch = (...drops: BotWorldState[][]) => {
    const w = xpRateWatch();
    // each on its own ticks: the next begins ten after the last
    drops.forEach((d, i) =>
        d.forEach(s =>
            w.observe({
                ...s,
                tick: s.tick + 10 * i,
                gameMessages: s.gameMessages.map(m => ({ ...m, tick: m.tick + 10 * i })),
            }),
        ),
    );
    return w;
};
const times = (n: number, d: BotWorldState[]) => Array.from({ length: n }, () => d);

describe('what a route plays on', () => {
    test('one drop as the plans have it settles the rate: a later odd one is not looked at', () => {
        expect(watch(log(625)).wrong()).toBeNull();
        expect(watch(log(625), ...times(9, log(250))).wrong()).toBeNull();
        // the client shows whole XP: 84.3 x 25 is 2,107.5
        for (const shown of [2107, 2108]) expect(watch(pocket(shown), ...times(9, pocket(843))).wrong()).toBeNull();
    });

    test('nothing seen yet is no reason to stop', () => {
        expect(watch().wrong()).toBeNull();
    });

    test('fewer odd drops than it takes, or odd ones that are not alike', () => {
        expect(watch(...times(WRONG_DROPS - 1, log(250))).wrong()).toBeNull();
        expect(watch(log(250), log(1250), log(250), log(1250)).wrong()).toBeNull();
    });
});

describe('what stops it', () => {
    test(`${WRONG_DROPS} drops at one other rate, whatever paid them`, () => {
        const why = watch(log(250), pocket(843), log(250)).wrong();
        for (const s of ['Woodcutting', '10x', '25x', '1 Logs gave 250 XP, not 625', '--any-xp-rate'])
            expect(why).toContain(s);
        expect(watch(...times(WRONG_DROPS, log(25))).wrong()).toContain('about 1x');
    });

    test("a single quest's reward", () => {
        expect(watch(ghost(11_250)).wrong()).toContain('the priest quest gave 11250 XP, not 28125');
        expect(watch(ghost(28_125)).wrong()).toBeNull();
    });

    test('Slayer by its own rate, the general one known already', () => {
        expect(watch(log(625), ...times(9, kill(220))).wrong()).toBeNull();
        expect(watch(log(625), ...times(WRONG_DROPS, kill(550))).wrong()).toContain('Slayer XP at about 25x');
        expect(watch(...times(WRONG_DROPS, kill(22))).wrong()).toContain('about 1x');
    });

    test('not by a Slayer kill shared with another player, or one that pays a bonus', () => {
        expect(watch(...times(9, kill(110))).wrong()).toBeNull();
        expect(watch(...times(9, kill(300))).wrong()).toBeNull();
    });
});

const none = (d: BotWorldState[]) => expect(readings(d[0]!, d[1]!)).toEqual([]);
const two = (w: World) => w.message("You pick the man's pocket.").message("You pick the man's pocket.");

describe('a drop whose cause is not plain says nothing', () => {
    test('XP with nothing gained, or an item with no XP', () => {
        none(drop('Woodcutting', 250, same, same));
        none(log(0));
    });
    test('the wood of the Kharazi Jungle, plain Logs at another XP', () => {
        const wood = drop('Woodcutting', 2500, same, w => w.inv('Logs').message('You get some wood.'));
        none(wood);
        expect(watch(...times(WRONG_DROPS, wood)).wrong()).toBeNull();
    });

    test('two of the item, or two kinds, in one tick', () => {
        none(drop('Woodcutting', 1250, same, w => w.inv('Logs', 2)));
        none(drop('Woodcutting', 1250, same, w => w.inv('Logs').inv('Oak logs')));
        none(drop('Prayer', 225, same, w => w.inv('Bones')));
    });
    test('two pockets, one not in the table, and a message of an earlier tick', () => {
        none(drop('Thieving', 400, same, two));
        none(pocket(400, "stranger's"));
        const [a, b] = pocket(2108);
        const old = b!.gameMessages.map(m => ({ ...m, tick: 100 }));
        none([a!, { ...b!, gameMessages: old }]);
    });
    test('across a missed tick, a restarted client or a login', () => {
        const [a, b] = log(250);
        none([a!, { ...b!, tick: 102 }]);
        none([a!, { ...b!, tick: 3 }]);
        none([{ ...a!, inGame: false }, b!]);
    });
    test('a quest that was done already when first seen', () => {
        none(
            drop(
                'Prayer',
                11_250,
                w => w.quests({ priest: 'done' }),
                w => w.quests({ priest: 'done' }),
            ),
        );
    });
    test('a kill of a monster whose hitpoints the client does not know', () => {
        none(drop('Slayer', 25, same, w => w.npcBeside('Banshee', { hp: 0 })));
    });
});

test('a bone buried is read by its kind', () => {
    const [a, b] = drop('Prayer', 375, w => w.inv('Big bones'), same);
    expect(readings(a!, b!)).toEqual([{ skill: 'Prayer', what: '1 Big bones buried', base: 15, gained: 375 }]);
});

const read = (file: string) => readFileSync(join(REPO_ROOT, 'server/content/scripts', file), 'utf8');
/** Each `[section]` of a config file, as its `key` -> values. */
const sections = (text: string) =>
    text.split(/^\[/m).map(part => (key: string) => {
        const lines = part.split('\n').map(l => l.trim());
        return lines.filter(l => l.startsWith(key)).map(l => l.slice(key.length));
    });
const config = (item: string) => item.toLowerCase().replaceAll(' ', '_');

describe('the tables are as the content has them', () => {
    test('logs and ores', () => {
        const trees = sections(read('skill_woodcutting/configs/trees.dbrow'));
        for (const [item, xp] of Object.entries(GAINED.Woodcutting!)) {
            // jungle trees give plain logs for more, with a machete and not an axe: no route cuts them
            const of = trees.filter(t => t('data=product,').includes(config(item)));
            expect([item, of.map(t => t('data=productexp,')[0])]).toEqual([
                item,
                item === 'Logs' ? expect.arrayContaining([String(xp * 10)]) : [String(xp * 10)],
            ]);
        }
        const rocks = sections(read('skill_mining/configs/mine.dbrow'));
        for (const [item, xp] of Object.entries(GAINED.Mining!)) {
            const of = rocks.filter(r => r('data=rock_output,').includes(config(item)));
            expect([item, of.map(r => r('data=rock_exp,')[0])]).toEqual([item, [String(xp * 10)]]);
        }
    });

    test('fish', () => {
        const fish = read('skill_fishing/configs/fishing.struct');
        for (const [item, xp] of Object.entries(GAINED.Fishing!)) {
            const name = item.replace('Raw ', '');
            expect([
                item,
                new RegExp(`^\\[fishing_struct_${name}\\]\\nparam=productexp,(\\d+)`, 'm').exec(fish)?.[1],
            ]).toEqual([item, String(xp * 10)]);
        }
    });

    test('bones and pockets', () => {
        const bones = sections(read('skill_prayer/configs/bones.obj'));
        for (const [item, xp] of Object.entries(BURIED)) {
            const of = bones.filter(b => b('name=').includes(item));
            expect([item, of.map(b => b('param=bone_exp,')[0])]).toEqual([item, [String(xp * 10)]]);
        }
        const rows = sections(read('skill_thieving/configs/pickpocking/pickpocket.dbrow'));
        for (const [pocketName, xp] of Object.entries(POCKETS)) {
            const of = rows.filter(r => r('data=pocket,').includes(pocketName));
            expect([pocketName, of.map(r => r('data=experience,')[0])]).toEqual([
                pocketName,
                [String(Math.round(xp * 10))],
            ]);
        }
    });

    test('quest rewards', () => {
        const files: Record<string, string> = {
            priest: 'quests/quest_priest/scripts/quest_priest.rs2',
            waterfall: 'quests/quest_waterfall/scripts/quest_waterfall.rs2',
            arena: 'quests/quest_arena/scripts/quest_arena.rs2',
        };
        expect(Object.keys(files)).toEqual(Object.keys(REWARDS));
        for (const [id, rewards] of Object.entries(REWARDS)) {
            const done = read(files[id]!).split(`[queue,${id}_quest_complete]`)[1]!.split(/^\[/m)[0]!;
            const paid = [...done.matchAll(/stat_advance\((\w+), (\d+)\)/g)].map(m => [m[1], Number(m[2]) / 10]);
            expect(paid).toEqual(Object.entries(rewards).map(([k, xp]) => [k.toLowerCase(), xp]));
        }
    });
});
