// Every fight phase that ends on `not(inCombat)`: chosen for an attacker, it goes on while attacked or in its own fight and
// ends once the fight is over, with the client's combat flag still up (it outlasts the last hit by up to 32 ticks).
import { describe, expect, test } from 'bun:test';
import type { PlanDef, PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import babyBlues from '../../plans/baby-blues-prayer';
import clockTower from '../../plans/clock-tower';
import dragonSlayer from '../../plans/dragon-slayer';
import elemental from '../../plans/elemental-workshop';
import fightArena from '../../plans/fight-arena';
import fishingContest from '../../plans/fishing-contest';
import { inCombat } from '../../plans/lib/view';
import prayer99 from '../../plans/prayer-99';
import rangedDragons from '../../plans/ranged-dragons';
import ikov from '../../plans/temple-of-ikov';
import touristTrap from '../../plans/tourist-trap';
import treeGnome from '../../plans/tree-gnome-village';
import { type World, world } from '../world';

const view = (def: PlanDef, w: World): PlanView =>
    planView(w.build(), {
        def,
        summaries: new Map(def.phases.map(p => [p.name, { runs: 0 }])),
        last: null,
        bank: null,
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
    });

const HIT = 100;
/** The flag up, the last hit taken `ago` ticks before. */
const flagged = (ago: number) =>
    world({ ...world().build(), tick: HIT + ago }).player({ inCombat: true, lastDamageTick: HIT });

const at = (w: World) => inCombat(view(babyBlues, w));

describe('inCombat', () => {
    test('holds for an attacker beside the bot, a recent hit and a fight of its own', () => {
        expect(at(flagged(20).npcBeside('Goblin', { attacking: true }))).toBe(true);
        expect(at(flagged(5))).toBe(true);
        const goblin = flagged(20).npc('Goblin', 3230, 3218, { index: 7, options: ['Attack'], healthPercent: 60 });
        expect(at(goblin)).toBe(false);
        const s = goblin.build();
        const combat = { ...s.player!.combat, targetType: 'npc' as const, targetIndex: 7 };
        expect(at(world({ ...s, player: { ...s.player!, combat } }))).toBe(true);
    });
    test('does not hold for the flag alone', () => {
        expect(at(flagged(11))).toBe(false);
        expect(at(world().player({ inCombat: false }))).toBe(false);
    });
});

const PHASES: [plan: PlanDef, phase: string][] = [
    [babyBlues, 'defend'],
    [prayer99, 'defend'],
    [rangedDragons, 'defend'],
    [clockTower, 'fight'],
    [dragonSlayer, 'lair-defend'],
    [elemental, 'defend'],
    [fishingContest, 'defend-forester'],
    [fishingContest, 'defend-guard'],
    [ikov, 'defend-ice-spider'],
    [touristTrap, 'defend'],
    [touristTrap, 'defend-mine'],
    [treeGnome, 'defend-commander'],
    [treeGnome, 'defend-trooper'],
];

describe('a phase until the fight is over', () => {
    test.each(PHASES.map(([def, name]) => [`${def.name} ${name}`, def, name] as const))('%s', (_, def, name) => {
        const until = def.phases.find(p => p.name === name)!.until!;
        expect(until(view(def, flagged(1).npcBeside('Goblin', { attacking: true })))).toBe(false);
        expect(until(view(def, flagged(20).npcBeside('Goblin', { attacking: true })))).toBe(false);
        expect(until(view(def, flagged(20)))).toBe(true);
    });
});

test('fight-arena fights the General who turned on the bot from across the arena, before his first hit', () => {
    const arena = world()
        .player({ at: { x: 2595, z: 3161 } })
        .recentDialog(['Nooooo! Bouncer! How dare you?']);
    const fight = fightArena.phases.find(p => p.name === 'khazard')!;
    const general = (onMe: boolean) =>
        view(fightArena, arena.npc('General Khazard', 2604, 3161, { options: ['Attack'], inCombat: onMe }));
    expect(fight.when!(general(true))).toBe(true);
    expect(fight.when!(general(false))).toBe(false);
});
