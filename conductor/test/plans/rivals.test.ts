// The quest legs beside other players, who take, kill, open or leave in another state what the server has one of.
import { describe, expect, test } from 'bun:test';
import type { PlanDef } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import dustyKey from '../../plans/dusty-key';
import eadgarsRuse from '../../plans/eadgars-ruse';
import elementalWorkshop from '../../plans/elemental-workshop';
import fightArena from '../../plans/fight-arena';
import holyGrail from '../../plans/holy-grail';
import junglePotion from '../../plans/jungle-potion';
import knightsSword from '../../plans/knights-sword';
import lostCity from '../../plans/lost-city';
import merlinsCrystal from '../../plans/merlins-crystal';
import natureSpirit from '../../plans/nature-spirit';
import observatory from '../../plans/observatory';
import plagueCity from '../../plans/plague-city';
import recutDramen from '../../plans/recut-dramen';
import restlessGhost from '../../plans/restless-ghost';
import trollStronghold from '../../plans/troll-stronghold';
import waterfallRush from '../../plans/waterfall-rush';
import type { BotWorldState } from '../../../sdk/types';
import { simulatePlan } from '../simulate';
import { type World, world } from '../world';

/** The player index an NPC placed as `attacking` faces (world.ts). */
const FACED = 1;

interface Seen {
    ran?: string[];
    last?: string;
    journal?: string;
    lastStatus?: 'done' | 'failed';
}
const viewOf = (plan: PlanDef, w: World, { ran = [], last, lastStatus = 'done', journal }: Seen = {}) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: ran.includes(p.name) ? 1 : 0 }])),
        last: last ? { phase: last, status: lastStatus, reason: '' } : null,
        bank: null,
        journal: { text: () => journal, age: () => (journal === undefined ? undefined : 1) },
        slayer: undefined,
    });
const fighter = () => world().skill('Attack', 85).skill('Strength', 85).skill('Defence', 85).skill('Prayer', 70);
const phaseOf = (plan: PlanDef, name: string) => {
    const p = plan.phases.find(q => q.name === name);
    if (!p) throw new Error(`${plan.name} has no ${name}`);
    return p;
};
const applies = (plan: PlanDef, name: string, w: World, seen?: Seen) =>
    phaseOf(plan, name).when!(viewOf(plan, w, seen));
const next = (plan: PlanDef, w: World, seen?: Seen) => {
    const v = viewOf(plan, w, seen);
    return plan.phases.find(p => !p.when || p.when(v))?.name;
};

describe('what the server has one of is waited out', () => {
    test.each([
        [lostCity, ['shamus', 'spirit', 'chop-dramen']],
        [recutDramen, ['spirit', 'chop-dramen']],
        [merlinsCrystal, ['crystal', 'mordred']],
        [holyGrail, ['titan', 'titan-melee']],
        [dustyKey, ['jailer']],
        [trollStronghold, ['dad', 'guard-key', 'berry-key', 'cell-godric', 'cell-eadgar']],
        [eadgarsRuse, ['thistle']],
        [junglePotion, ['vine', 'palm', 'scorched', 'rock', 'cave-herb']],
        [knightsSword, ['mine-blurite']],
        [waterfallRush, ['rope-rock', 'swim']],
        [plagueCity, ['pipe', 'enter-house', 'house-ask', 'rehnisons']],
        [elementalWorkshop, ['water-lever', 'air-lever', 'bellows']],
        [fightArena, ['free-jeremy']],
    ] as [PlanDef, string[]][])('$name', (plan, names) => {
        for (const name of names) expect([name, phaseOf(plan, name).lone]).toEqual([name, true]);
    });

    test('and the bosses are attacked while they only show as busy', () => {
        for (const [plan, name] of [
            [lostCity, 'spirit'],
            [merlinsCrystal, 'mordred'],
            [holyGrail, 'titan'],
            [dustyKey, 'jailer'],
            [trollStronghold, 'dad'],
        ] as const) {
            const { params } = phaseOf(plan, name);
            const given = typeof params === 'function' ? params(viewOf(plan, fighter())) : params;
            expect(given).toMatchObject({ lone: true });
        }
    });
});

const ends = (name: string, w: World) => {
    const { until: u } = phaseOf(lostCity, name);
    return (u as (v: unknown) => boolean)(viewOf(lostCity, w));
};

describe('the Tree Spirit', () => {
    const TREE = { x: 2860, z: 9738 };
    const atTree = (inv: string[] = [], quest: 'started' | 'done' = 'started') =>
        ['Knife', 'Bronze axe', 'Shark', ...inv].reduce(
            (w, name, i) => w.inv(name, 1, { id: 10 + i }),
            world()
                .player({ at: TREE })
                .quests({ zanaris: quest })
                .recentDialog(['The leprechaun magically disappears.']),
        );
    const READ = { journal: 'x' };
    const rivals = (w: World, inCombat: boolean) =>
        w
            .otherPlayer('Rival', 7, { x: TREE.x + 1, z: TREE.z + 1 })
            .npc('Tree spirit', TREE.x + 2, TREE.z, { options: ['Attack'], inCombat });

    test("another player's spirit is fought for, free or not; with none the tree is chopped for one", () => {
        for (const busy of [true, false]) expect(next(lostCity, rivals(atTree(), busy), READ)).toBe('spirit');
        expect(next(lostCity, atTree(), READ)).toBe('chop-dramen');
    });

    test('the chop ends as a spirit comes, and the fight as it is gone', () => {
        expect(ends('chop-dramen', atTree())).toBe(false);
        expect(ends('chop-dramen', rivals(atTree(), true))).toBe(true);
        expect(ends('spirit', rivals(atTree(), true))).toBe(false);
        expect(ends('spirit', atTree())).toBe(true);
    });

    test("a restart whose own is beaten chops beside another player's: the journal says so", () => {
        const w = rivals(atTree(), true);
        expect(next(lostCity, w)).toBe('journal-read');
        expect(next(lostCity, w, { journal: 'I can find a Dramen Tree in a cave on Entrana' })).toBe('spirit');
        const beaten = 'With the Spirit defeated I can cut a branch from the tree';
        expect(next(lostCity, w, { journal: beaten })).toBe('chop-dramen');
    });

    test('it is nothing to a bot that is past it: with the quest done, or a branch in the pack', () => {
        expect(next(recutDramen, rivals(atTree([], 'done'), true))).toBe('chop-dramen');
        expect(next(lostCity, rivals(atTree(['Dramen branch']), true))).not.toBe('spirit');
    });
});

const bloom = (w: World) => w.loc('Fungi on log', 3439, 3348, { options: ['Pick'] });

describe('Nature Spirit at the logs', () => {
    const LOGS = { x: 3440, z: 3349 };
    const BLESSED = "Now that you're now blessed, go.";
    const logs = () =>
        fighter()
            .player({ at: LOGS })
            .quests({ priestperil: 'done', druidspirit: 'started' })
            .equipment({ name: 'Ghostspeak amulet', id: 552 })
            .inv('Mirror', 1, { id: 2966 })
            .inv('Silver sickle', 1, { id: 2961 })
            .recentDialog([BLESSED]);
    const JOURNAL = { journal: 'Filliman gave me a spell.' };
    const scroll = logs().inv('Druidic spell', 1, { id: 2968 });
    const used = logs().inv('A used spell', 1, { id: 2969 });
    const castAgo = (n: number) =>
        used
            .tick(1000)
            .message('You cast the spell in the swamp.')
            .tick(1000 + n);

    test("another player's fungus is not picked, nor the spell cast under it, until the bot has cast its own", () => {
        expect(next(natureSpirit, scroll, JOURNAL)).toBe('cast-spell');
        expect(next(natureSpirit, bloom(scroll), JOURNAL)).toBe('bloom-over');
        expect(next(natureSpirit, bloom(used), JOURNAL)).toBe('pick-first');
    });

    test('its own fungus gone to another player, it asks Filliman for another scroll', () => {
        const ran = { ...JOURNAL, ran: ['cast-spell'] };
        expect(next(natureSpirit, castAgo(5), ran)).toMatch(/^settle-/);
        expect(next(natureSpirit, castAgo(60), ran)).toBe('to-bank');
        const island = castAgo(60).player({ at: { x: 3440, z: 3335 } });
        expect(next(natureSpirit, island, ran)).toBe('summon-spell');
        expect(next(natureSpirit, island.npc('Filliman Tarlock', 3440, 3336), ran)).toBe('spell-again');
        // With the fungus on its stone the used spell goes on the other.
        expect(next(natureSpirit, island.message('The stone seems to absorb the fungus.'), ran)).toBe('spirit-stone');
    });

    test('restarted in the swamp with the used scroll and no fungus, it goes for another scroll', () => {
        expect(next(natureSpirit, used, JOURNAL)).toBe('to-bank');
        const island = used.player({ at: { x: 3440, z: 3335 } });
        expect(next(natureSpirit, island, { ...JOURNAL, ran: ['jump-in'] })).toBe('summon-spell');
        // Started there, the journal tells whether the fungus is on its stone.
        expect(next(natureSpirit, island, JOURNAL)).toBe('summon-spell');
        const set = { journal: 'The Mort Myre Fungi was absorbed into the nature stone' };
        expect(next(natureSpirit, island, set)).toBe('spirit-stone');
        // With no journal read it may be there.
        expect(next(natureSpirit, island, { ran: ['start'] })).toBe('spirit-stone');
    });

    test("three of another player's fungi and a pouch that refuses them: one more cast, one more pick, then the pouch", () => {
        const full = logs()
            .inv('Silver sickle(b)', 1, { id: 2963 })
            .inv('Mort myre fungi', 3, { id: 2970 })
            .inv('Druid pouch', 1, { id: 2957 });
        expect(next(natureSpirit, full, JOURNAL)).toBe('fill');
        const refused = full.tick(100).recentDialog(["You've not been told how to use this item yet."]).tick(110);
        expect(next(natureSpirit, refused, { ...JOURNAL, last: 'fill', lastStatus: 'failed' })).toBe('cast-sickle');
        const cast = { ...JOURNAL, ran: ['cast-sickle'], last: 'cast-sickle' };
        expect(next(natureSpirit, bloom(refused), cast)).toBe('pick-fungi');
        // Not from a bloom that is not the bot's.
        expect(next(natureSpirit, bloom(refused), { ...cast, last: 'ghasts' })).toBe('bloom-over');
        // With no slot for the pick one of the three makes room.
        const packed = Array.from({ length: 21 }).reduce<World>(
            (w, _, i) => w.inv(`Junk ${i}`, 1, { id: 5000 + i }),
            refused,
        );
        expect(packed.build().inventory).toHaveLength(28);
        expect(next(natureSpirit, bloom(packed), cast)).toBe('spare-fungi');
        const picked = refused.message('You pick a mushroom from the log.');
        expect(next(natureSpirit, picked, { ...cast, last: 'pick-fungi' })).toBe('fill');
    });

    test("another player's Ghast is left to them, and one unseen is made visible", () => {
        const swamp = fighter()
            .player({ at: { x: 3436, z: 3360 } })
            .quests({ priestperil: 'done', druidspirit: 'started' })
            .equipment({ name: 'Ghostspeak amulet', id: 552 })
            .inv('Silver sickle(b)', 1, { id: 2963 })
            .inv('Druid pouch', 3, { id: 2958 });
        const theirs = swamp
            .npc('Ghast', 3441, 3360, { attacking: true })
            .otherPlayer('Rival', FACED, { x: 3442, z: 3360 });
        const seen = { journal: 'x' };
        expect(applies(natureSpirit, 'ghasts', theirs, seen)).toBe(false);
        expect(applies(natureSpirit, 'reveal', theirs.npc('Ghast', 3437, 3362, { id: 1052 }), seen)).toBe(true);
        expect(applies(natureSpirit, 'reveal', theirs, seen)).toBe(false);
        expect(phaseOf(natureSpirit, 'reveal').params).toMatchObject({ npcId: 1052 });
        const mine = swamp.npc('Ghast', 3437, 3360, { attacking: true });
        expect(applies(natureSpirit, 'ghasts', mine, seen)).toBe(true);
    });
});

describe('Fight Arena', () => {
    const ring = world()
        .player({ at: { x: 2597, z: 3160 } })
        .quests({ arena: 'started' })
        .recentDialog(["You saved my life and my son's.", 'Take him to the cells.']);
    const caged = ring.npc('Khazard Scorpion', 2607, 3159, { options: ['Attack'] });

    test('a beast back in its cage is fought for once, then Jeremy is talked to; one that is out is fought', () => {
        expect(applies(fightArena, 'scorpion', caged)).toBe(true);
        expect(applies(fightArena, 'scorpion', caged, { ran: ['scorpion'] })).toBe(false);
        expect(applies(fightArena, 'nudge', caged, { ran: ['scorpion'] })).toBe(true);
        const out = ring.npc('Khazard Scorpion', 2600, 3159, { options: ['Attack'] });
        expect(applies(fightArena, 'scorpion', out, { ran: ['scorpion'] })).toBe(true);
    });

    test('with the General dead his words after the Scorpion never come: the Bouncer on the bot is enough', () => {
        const fighting = ring.player({ inCombat: true, lastDamageTick: ring.build().tick });
        const bouncer = fighting.npc('Bouncer', 2598, 3160, { attacking: true });
        expect(applies(fightArena, 'bouncer', bouncer)).toBe(true);
        expect(applies(fightArena, 'bouncer', fighting)).toBe(false);
    });
});

describe('Troll Stronghold', () => {
    const points = { activePrayers: [], prayerPoints: 70, prayerLevel: 70 };
    const plateau = world({ ...fighter().build(), prayers: points })
        .player({ at: { x: 2900, z: 3620 } })
        .quests({ troll: 'started' })
        .inv('Tuna', 9, { id: 361 });
    const troll = plateau.npc('Mountain Troll', 2905, 3620, { attacking: true });

    test("a troll in another player's fight is not the bot's to fight off", () => {
        expect(applies(trollStronghold, 'troll-defend', troll)).toBe(true);
        // The one it faces, not merely one who stands nearer.
        expect(applies(trollStronghold, 'troll-defend', troll.otherPlayer('Rival', FACED, { x: 2906, z: 3620 }))).toBe(
            false,
        );
        expect(applies(trollStronghold, 'troll-defend', troll.otherPlayer('Passer-by', 7, { x: 2906, z: 3620 }))).toBe(
            true,
        );
    });
});

describe('Restless Ghost', () => {
    test('a coffin another player left open calls the ghost by its Search', () => {
        const { params } = phaseOf(restlessGhost, 'open-coffin');
        const option = new RegExp((params as { option: string }).option);
        for (const o of ['Open', 'Search']) expect(option.test(o)).toBe(true);
        expect(option.test('Close')).toBe(false);
    });

    test('a coffin shut between the opening and the skull is opened again', async () => {
        const GRAVE = { x: 3248, z: 3195 };
        const at = world()
            .player({ at: GRAVE })
            .quests({ priest: 'started' })
            .equipment({ name: 'Ghostspeak amulet', id: 552 })
            .inv('Skull', 1, { id: 964 });
        const coffin = (options: string[]) => at.loc('Coffin', 3249, 3192, { options });
        const opened = coffin(['Close', 'Search']);
        const seen = { ran: ['open-coffin-final'], journal: 'stolen his skull' };
        expect(next(restlessGhost, opened, { ...seen, last: 'open-coffin-final' })).toBe('use-skull');
        // The use failed on the shut coffin, which is no end of the plan: the opening is next.
        expect(phaseOf(restlessGhost, 'use-skull').onFail).toBe('continue');
        const shut = coffin(['Open', 'Search']);
        expect(next(restlessGhost, shut, { ...seen, last: 'use-skull', lastStatus: 'failed' })).toBe(
            'open-coffin-final',
        );
    });
});

describe('Observatory', () => {
    test('a chest others keep shutting is opened and searched again until the key is had', async () => {
        const CHEST = { x: 2428, z: 9419 };
        const SHUT_IN_VAIN = 4;
        const chest = (options: string[]) => (st: BotWorldState) =>
            world({ ...st, nearbyLocs: [] })
                .loc('Chest', CHEST.x, CHEST.z, { options, id: options.includes('Search') ? 2198 : 2197 })
                .build();
        let opens = 0;
        const steps = observatory.phases.filter(p => p.name === 'chest-search' || p.name === 'chest-open');
        const r = await simulatePlan(
            { ...observatory, phases: steps, needs: undefined, until: v => v.inv('Keep key') > 0 },
            {
                timeline: [
                    world()
                        .player({ at: { x: 2428, z: 9420 } })
                        .quests({ itgronigen: 'started' })
                        .loc('Chest', CHEST.x, CHEST.z, { options: ['Open'], id: 2197 })
                        .build(),
                ],
                react: (action, state) => {
                    if (action.type !== 'interactLoc') return undefined;
                    const at = state.tick;
                    if (state.nearbyLocs[0]!.options.includes('Search'))
                        return st => world(st).inv('Keep key', 1, { id: 601 }).build();
                    // Open for three ticks, until a rival shuts it; the last time it stays open.
                    const stays = ++opens > SHUT_IN_VAIN;
                    return st => chest(stays || st.tick < at + 3 ? ['Close', 'Search'] : ['Open'])(st);
                },
            },
        );
        expect(r.result).toMatchObject({ status: 'done' });
    });
});
