// What the real route does after a death that takes a thing an earlier leg fetches (lib/route-go-on.ts).
import { beforeAll, expect, test } from 'bun:test';
import { memoryDeaths } from '../lib/deaths';
import { gains } from '../lib/route-needs';
import type { PlanResult } from '../lib/plan';
import type { RouteDef } from '../lib/route';
import { type LegRun, runRoute } from '../lib/route-run';
import { routeView } from '../lib/route-view';
import { type LegPlan, loadRoute, loadRoutePlans } from '../lib/run-cli';
import { world } from './world';

let route: RouteDef;
let plans: Map<unknown, LegPlan>;
beforeAll(async () => {
    ({ def: route } = await loadRoute('ironman'));
    ({ plans } = await loadRoutePlans(route));
});

const TRAINED =
    'Attack,Defence,Strength,Hitpoints,Ranged,Prayer,Magic,Cooking,Woodcutting,Fletching,Fishing,Firemaking,Crafting,Smithing,Mining,Agility,Thieving';
const QUESTS =
    'runemysteries,priest,priestperil,druid,junglepotion,waterfall,squire,elemental_workshop,arthur,grail,zanaris,druidspirit,death,troll,eadgar,mortton,elena';
const BANK = {
    Coins: 900_000,
    Swordfish: 2000,
    Shark: 900,
    Kebab: 900,
    'Dragon dagger': 1,
    'Rune pickaxe': 1,
    Rope: 9,
    'Law rune': 3000,
    'Water rune': 4000,
    'Fire rune': 9000,
    'Air rune': 9000,
    'Earth rune': 2000,
    'Nature rune': 3000,
    'Staff of air': 1,
    'Staff of fire': 1,
    'Law talisman': 1,
    'Pestle and mortar': 1,
    'Magic shortbow': 1,
    'Climbing boots': 1,
    Bucket: 10,
    'Ball of wool': 1,
    'Gold bar': 1,
    Diamond: 1,
    'Shantay pass': 9,
};
/** An account that has done all but these skills. */
const account = (levels: Record<string, [number, number]>) => {
    let w = TRAINED.split(',').reduce((at, s) => at.skill(s, 99, 13_100_000), world().tick(100));
    for (const [s, [level, xp]] of Object.entries(levels)) w = w.skill(s, level, xp);
    return w.quests(Object.fromEntries(QUESTS.split(',').map(q => [q, 'done' as const])));
};

/** A run that fails, but for `how`. */
const run = (lr: LegRun, how: Partial<PlanResult>) =>
    Promise.resolve({
        task: `plan:${lr.leg.name}`,
        runId: 'r',
        status: 'failed',
        reason: `${lr.leg.name} stub`,
        xpGained: {},
        phases: [],
        recent: [],
        ...how,
    } as unknown as PlanResult);

/** The item, the leg the death comes in, the leg that fetches it, the account, and what else it has. */
type Case = [string, string, string, Record<string, [number, number]>, Record<string, number>];
const CASES: Case[] = [
    [
        'Dusty key',
        'herblore-to-slayer',
        'dusty-key',
        { Herblore: [60, 280_000], Slayer: [1, 0], Runecraft: [1, 0] },
        { 'Dramen staff': 2 },
    ],
    [
        'Dramen staff',
        'power-amulet',
        'dramen-staff',
        { Herblore: [90, 5_400_000], Slayer: [40, 40_000], Runecraft: [1, 0] },
        { 'Dusty key': 1 },
    ],
    [
        'Body talisman',
        'body-runecraft-99',
        'body-talisman',
        { Herblore: [99, 13_100_000], Slayer: [99, 13_100_000], Runecraft: [40, 40_000] },
        { 'Dramen staff': 2, 'Dusty key': 1 },
    ],
];

test.each(CASES)('a death that takes the %s in %s is followed by %s', async (item, diesIn, fetches, levels, more) => {
    let has = true;
    const deaths = Object.assign(memoryDeaths(), { lost: [] as string[] });
    const ran: string[] = [];
    const result = await runRoute(route, {
        bot: 't',
        stops: [],
        plan: spec => plans.get(spec)!.def,
        readState: () => (has ? account(levels).inv(item, 1, { id: 1 }) : account(levels)).build(),
        bank: new Map(Object.entries({ ...BANK, ...more })),
        // a prep is told as its leg, and gets what the leg is for
        runPrep: lr => {
            ran.push(lr.prepFor!);
            if (lr.prepFor === fetches) has = true;
            return run(lr, { status: 'done' });
        },
        runLeg: lr => {
            ran.push(lr.leg.name);
            if (lr.leg.name === fetches) has = true;
            if (lr.leg.name !== diesIn || ran.filter(r => r === diesIn).length > 1) return run(lr, {});
            has = false;
            deaths.lost = [item];
            return run(lr, { code: 'died' });
        },
        appendJournal: () => {},
        goOn: { deaths, source: spec => plans.get(spec)?.source },
    });
    const at = ran.indexOf(diesIn);
    expect([ran, at, result.stop]).not.toEqual([ran, -1, result.stop]);
    expect(ran.slice(at + 1)).toContain(fetches);
    expect(ran.slice(ran.indexOf(fetches, at))).toContain(diesIn);
    expect(result.stop.code).not.toBe('deaths');
});

test("Hitpoints XP, as the Jailer's on the way to a new Dusty key, is no gain of the scale trips' leg", () => {
    const leg = route.legs.find(l => l.name === 'herblore-to-slayer')!;
    const at = (hitpoints: number, herblore: number) =>
        gains(
            leg,
            routeView(world().skill('Hitpoints', 88, hitpoints).skill('Herblore', 84, herblore).build(), new Map()),
        );
    expect(at(463_995, 379_467)).toBe(at(461_380, 379_467));
    expect(at(463_995, 379_500)).not.toBe(at(463_995, 379_467));
});

test('killed on the Wilderness course the leg is put off, and the route goes on with the next', async () => {
    const quests = Object.fromEntries(['priest', 'waterfall', 'hetty'].map(q => [q, 'done' as const]));
    const skills = { Agility: [60, 280_000], Herblore: [1, 0], Runecraft: [1, 0], Slayer: [1, 0] } as const;
    const deaths = memoryDeaths();
    const ran: string[] = [];
    await runRoute(route, {
        bot: 't',
        stops: [],
        plan: spec => plans.get(spec)!.def,
        readState: () => {
            const all = Object.entries(skills).map(
                ([s, [level, xp]]) => [s, [level, xp]] as [string, [number, number]],
            );
            return account(Object.fromEntries(all)).quests(quests).build();
        },
        bank: new Map(Object.entries({ ...BANK, 'Mithril scimitar': 1 })),
        runPrep: lr => run(lr, { status: 'done' }),
        runLeg: lr => {
            ran.push(lr.leg.name);
            return run(lr, lr.leg.name === 'agility-99' ? { code: 'died' } : {});
        },
        appendJournal: () => {},
        goOn: { deaths, source: spec => plans.get(spec)?.source },
    });
    const at = ran.indexOf('agility-99');
    expect(ran.slice(at, at + 2)).toEqual(['agility-99', 'rune-mysteries']);
});

test('two deaths with nothing gained on the Wilderness course hold up neither Herblore nor Slayer, and the leg stays undone', async () => {
    const levels: Record<string, [number, number]> = { Agility: [60, 280_000], Herblore: [60, 280_000] };
    Object.assign(levels, { Runecraft: [1, 0], Slayer: [1, 0] });
    const ran: string[] = [];
    const result = await runRoute(route, {
        bot: 't',
        stops: [],
        plan: spec => plans.get(spec)!.def,
        readState: () => account(levels).build(),
        bank: new Map(Object.entries({ ...BANK, 'Dramen staff': 2, 'Dusty key': 1 })),
        runPrep: lr => run(lr, { status: 'done' }),
        runLeg: lr => {
            ran.push(lr.leg.name);
            if (lr.leg.name === 'agility-99') return run(lr, { code: 'died' });
            // each leg brings what it is for
            if (/herblore/.test(lr.leg.name)) levels.Herblore = [99, 13_100_000];
            if (lr.leg.name === 'slayer-99') levels.Slayer = [99, 13_100_000];
            if (lr.leg.name === 'body-runecraft-99') levels.Runecraft = [99, 13_100_000];
            return run(lr, { status: 'done' });
        },
        appendJournal: () => {},
        goOn: { deaths: memoryDeaths(), source: spec => plans.get(spec)?.source },
    });
    const later = ['herblore-to-slayer', 'slayer-supplies', 'power-amulet'];
    expect(ran).toEqual(['agility-99', ...later, 'agility-99']);
    expect(result.stop.code).not.toBe('deaths');
    // undone, in the report's own list, and no row of it says done
    expect(result.status).toBe('failed');
    expect(result.putOff?.find(l => l.leg === 'agility-99')).toMatchObject({ code: 'died', tries: 2 });
    expect(result.legs.filter(l => l.leg === 'agility-99').map(l => l.status)).not.toContain('done');
});
