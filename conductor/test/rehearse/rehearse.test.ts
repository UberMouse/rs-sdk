// One quick rehearsal, so that the model keeps up with the runner and the tasks' params; the real sets run through
// tools/rehearse.ts (`--check` holds the model against recorded runs).
import { expect, test } from 'bun:test';
import zanaris from '../../../wiki/quest-facts/zanaris.json';
import type { QuestFacts } from '../../../wiki/world/quest-facts/types';
import lostCity from '../../plans/lost-city';
import { questOf, rehearseCase } from '../../rehearse/cases';
import { holds } from '../../rehearse/conditions';
import { Game } from '../../rehearse/game';
import { heardAt } from '../../rehearse/heard';
import { startsOf } from '../../rehearse/starts';

const facts = zanaris as unknown as QuestFacts;

// From the Dramen tree on: a plain case of the whole quest plans walks over half the map.
test('Lost City rehearses to done from the Dramen tree', async () => {
    expect(questOf(lostCity)).toBe('zanaris');
    const [packed] = startsOf(lostCity, facts);
    const start = {
        ...packed!,
        at: { x: 2860, z: 9736, level: 0 },
        stage: facts.stages.zanaris_spirit_defeated!,
        held: { ...packed!.held, bronze_axe: 1 },
        said: ['With the Tree Spirit defeated you can now chop the tree.'],
    };
    const c = await rehearseCase(lostCity, facts, [start], 1, []);
    expect(c.failure).toBeNull();
    expect(c.game.stage).toBe(facts.complete);
});

test('a script condition reads as it holds, and as null when it cannot be read', () => {
    const game = {
        varp: (n: string) => ({ bits: 4, other: null })[n] ?? null,
        held: (o: string) => (o === 'holy_grail' ? 1 : 0),
        free: () => 3,
        npc: () => false,
    };
    const read = (s: string) => holds(s, game);
    expect(read('testbit(%bits, 2) = 1')).toBe(true);
    expect(read('%bits >= 5')).toBe(false);
    expect(read('~obj_gettotal(holy_grail) > 0 = false')).toBe(false);
    expect(read('inv_freespace(inv) <= 3')).toBe(true);
    expect(read('npc_find(coord, sir_percival, 4, 0) = false')).toBe(true);
    expect(read('%other >= 1')).toBeNull();
    expect(read('~check_axis(coord, loc_coord, loc_angle) = false')).toBeNull();
});

const SHAMUS = 'quests/quest_zanaris/scripts/shamus.rs2:46';

test('what a talk shows before the server saves the stage leaves out what it shows after', () => {
    expect(heardAt(SHAMUS, true).at(-1)).toContain('running a ship from Port Sarim');
    expect(heardAt(SHAMUS).at(-1)).toBe('The leprechaun magically disappears.');
});

test('a talk cut short is read and makes no step; the next one makes it', () => {
    const [start] = startsOf(lostCity, facts);
    const game = new Game(
        facts,
        { ...start!, at: { x: 3148, z: 3203, level: 0 }, stage: 1, held: { bronze_axe: 1 } },
        () => 0.5,
    );
    const talk = () => game.run('talk', { npc: '^Shamus$', choices: ['How does it fit'] });
    expect(game.run('interact', { target: 'loc', name: '^Tree$', option: '^Chop$' })).toBeNull();
    game.cuts = true;
    talk();
    expect([game.cut, game.stage]).toEqual([true, 1]);
    expect(game.said.join(' ')).toContain('Port Sarim');
    game.cuts = false;
    expect(talk()).toBeNull();
    expect([game.cut, game.stage]).toEqual([false, 2]);
});
