// What the game says of a Slayer task (lib/slayer.ts): every phrasing the content scripts use, and what a memory
// keeps of the states it observes. The wording is skill_slayer/scripts/slayer_master.rs2, slayer_gem.rs2 and
// slayer_task.rs2.
import { describe, expect, test } from 'bun:test';
import {
    parseSlayerText,
    SLAYER_MASTERS,
    slayerKey,
    slayerMemory,
    slayerSaid,
    type SlayerChange,
} from '../../lib/slayer';
import { z } from 'zod/v4';
import type { BotAction } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import { send, wait } from '../../core/op';
import { definePlan, phase } from '../../lib/plan';
import { defineTask } from '../../lib/task';
import { act } from '../core/fixtures';
import { simulatePlan } from '../simulate';
import { world } from '../world';

describe('parseSlayerText', () => {
    test('the first task: the master\'s "We\'ll start you off hunting <name>" page', () => {
        expect(parseSlayerText("We'll start you off hunting Hill Giants, you'll need to kill 35 of them.")).toEqual({
            type: 'assigned',
            name: 'Hill Giants',
            count: 35,
        });
    });

    test('a later task: "Your new task is to kill <count> <name>."', () => {
        expect(parseSlayerText("Excellent, you're doing great. Your new task is to kill 42 Earth Warriors.")).toEqual({
            type: 'assigned',
            name: 'Earth Warriors',
            count: 42,
        });
        // A category named in the singular (task_name.enum), and a page the client wrapped over lines.
        expect(parseSlayerText('Your new task is to kill 31 Moss Giant.')).toEqual({
            type: 'assigned',
            name: 'Moss Giant',
            count: 31,
        });
        expect(parseSlayerText("Excellent, you're doing great. Your new task is to kill 20 Cave Crawlers.")).toEqual({
            type: 'assigned',
            name: 'Cave Crawlers',
            count: 20,
        });
    });

    test("the gem's report names the task in lower case with the kills left", () => {
        expect(parseSlayerText("You're currently assigned to kill hill giants; only 17 more to go.")).toEqual({
            type: 'gem',
            name: 'hill giants',
            left: 17,
        });
        expect(parseSlayerText("You're currently assigned to kill blue dragons; only 1 more to go.")).toEqual({
            type: 'gem',
            name: 'blue dragons',
            left: 1,
        });
    });

    test('no task: the gem says to see a master; completion is a game message', () => {
        expect(
            parseSlayerText(
                "You need something new to hunt. Come and see me when you can and I'll give you a new task.",
            ),
        ).toEqual({ type: 'none' });
        expect(parseSlayerText("You've completed your task, return to a Slayer Master.")).toEqual({
            type: 'completed',
        });
    });

    test('the refusals: an unfinished task (both wordings) and too weak a bot', () => {
        expect(parseSlayerText("You're still hunting something; come back when you've finished your task.")).toEqual({
            type: 'still-hunting',
        });
        expect(
            parseSlayerText(
                "You're still hunting something, although it's a tougher assignment than I'd normally give... I guess I could give you a new assignment if you'd like.",
            ),
        ).toEqual({ type: 'still-hunting' });
        expect(
            parseSlayerText(
                "Sorry, but you're not strong enough to be taught by me. Your best trainer would be Vannaka under Edgeville.",
            ),
        ).toEqual({ type: 'too-weak' });
    });

    test('other text is nothing', () => {
        expect(parseSlayerText("'Ello, and what are you after then?")).toBeNull();
        expect(parseSlayerText('You need something else')).toBeNull();
        expect(parseSlayerText('')).toBeNull();
    });

    test('keys compare as lower case with single spaces', () => {
        expect(slayerKey('Hill Giants')).toBe(slayerKey('hill  giants '));
        expect(slayerKey('Moss Giant')).toBe('moss giant');
    });

    test('every master has a tile', () => {
        expect(Object.keys(SLAYER_MASTERS)).toEqual(['Turael', 'Mazchna', 'Vannaka', 'Chaeldar', 'Duradel']);
        expect(SLAYER_MASTERS.Vannaka).toEqual({ x: 3147, z: 9914 });
    });
});

const base = world();

describe('slayerSaid', () => {
    test('reads the dialog history, the open dialog and game messages, oldest first, skipping player chat', () => {
        const s = base
            .message("You've completed your task, return to a Slayer Master.")
            .message("You've completed your task, return to a Slayer Master.", 2)
            .dialog({ text: 'Your new task is to kill 20 Goblins.' })
            .build();
        const s2 = {
            ...s,
            tick: 9,
            recentDialogs: [{ text: ['Your new task is to kill 30 Ogres.'], tick: 0, interfaceId: 1 }],
        };
        expect(slayerSaid(s2).map(e => [e.from, e.event.type])).toEqual([
            ['history', 'assigned'],
            ['message', 'completed'],
            ['dialog', 'assigned'],
        ]);
    });

    test('a page whose lines the client wrapped matches across the lines', () => {
        const s = {
            ...base.build(),
            recentDialogs: [{ text: ['Your new task is to kill', '30 Ogres.'], tick: 0, interfaceId: 1 }],
        };
        expect(slayerSaid(s).map(e => e.event)).toEqual([{ type: 'assigned', name: 'Ogres', count: 30 }]);
    });
});

const track = () => {
    const changes: SlayerChange[] = [];
    return { m: slayerMemory(c => changes.push(c)), changes };
};
/** `s` at `tick`, with the page recorded at its own tick. */
const at = (tick: number, page?: string) => {
    const w = world().series(tick + 1)[tick]!;
    return page === undefined ? w : { ...w, recentDialogs: [{ text: [page], tick, interfaceId: 1 }] };
};

describe('slayerMemory', () => {
    test('knows nothing until the game says something', () => {
        const { m, changes } = track();
        m.observe(at(0));
        expect(m.task()).toBeUndefined();
        expect(changes).toEqual([]);
    });

    test('an assignment says the task; completion says there is none', () => {
        const { m, changes } = track();
        m.observe(at(5));
        m.observe(at(8, "We'll start you off hunting Hill Giants, you'll need to kill 35 of them."));
        expect(m.task()).toEqual({ name: 'Hill Giants', key: 'hill giants', count: 35, left: 35 });
        const done = {
            ...at(40),
            gameMessages: [
                {
                    type: 0,
                    text: "You've completed your task, return to a Slayer Master.",
                    sender: '',
                    tick: 39,
                    fromSelf: false,
                },
            ],
        };
        m.observe(done);
        expect(m.task()).toBeNull();
        expect(changes.map(c => c.event)).toEqual(['assigned', 'completed']);
    });

    test('a page still in view is applied once, and again if it is said again after leaving view', () => {
        const { m, changes } = track();
        m.observe(at(0));
        const page = "Excellent, you're doing great. Your new task is to kill 30 Ogres.";
        const seen = at(3, page);
        m.observe(seen);
        m.observe({ ...seen, tick: 4 });
        m.observe({ ...seen, tick: 5 });
        expect(changes).toHaveLength(1);
        m.observe(at(6));
        // The same words on a later page are a new assignment of the same kind.
        m.observe(at(10, page));
        expect(changes).toHaveLength(2);
    });

    test('what the client carried over from before the first state is an older task and is not believed', () => {
        const { m } = track();
        m.observe({
            ...at(100),
            recentDialogs: [{ text: ['Your new task is to kill 30 Ogres.'], tick: 20, interfaceId: 1 }],
        });
        expect(m.task()).toBeUndefined();
    });

    test("the gem's report sets the kills left and keeps the count of the same task", () => {
        const { m } = track();
        m.observe(at(0));
        m.observe(at(2, 'Your new task is to kill 30 Ogres.'));
        m.observe(at(30, "You're currently assigned to kill ogres; only 12 more to go."));
        expect(m.task()).toEqual({ name: 'ogres', key: 'ogres', count: 30, left: 12 });
        // Another task than the one kept: its count is not known.
        m.observe(at(60, "You're currently assigned to kill hill giants; only 9 more to go."));
        expect(m.task()).toEqual({ name: 'hill giants', key: 'hill giants', count: 0, left: 9 });
        m.observe(at(80, "You need something new to hunt. Come and see me when you can and I'll give you a new task."));
        expect(m.task()).toBeNull();
    });

    test('a refusal changes nothing', () => {
        const { m, changes } = track();
        m.observe(at(0));
        m.observe(at(2, "You're still hunting something; come back when you've finished your task."));
        expect(m.task()).toBeUndefined();
        expect(changes).toEqual([]);
    });

    test('the open dialog counts at the tick it is seen', () => {
        const { m } = track();
        m.observe(at(0));
        m.observe(world().series(5)[4]!);
        const s = world().dialog({ text: 'Your new task is to kill 22 Cows.' }).series(8)[7]!;
        m.observe(s);
        expect(m.task()?.key).toBe('cows');
    });
});

// The handoff to a plan: what a phase's states show reaches the view of the phases after it.
const asks = defineTask({
    name: 'asks',
    description: 'plan test: a master says a task',
    params: z.object({}),
    steps: [
        {
            name: 'ask',
            when: () => true,
            *run() {
                yield* send(act('ask'));
                yield* wait('said', s => s.recentDialogs.length > 0, 5);
                return { done: 'asked' };
            },
        },
    ],
});
const kills = defineTask({
    name: 'kills',
    description: 'plan test: the last kill',
    params: z.object({}),
    steps: [
        {
            name: 'kill',
            when: () => true,
            *run() {
                yield* send(act('kill'));
                yield* wait('done', s => s.gameMessages.length > 0, 5);
                return { done: 'killed' };
            },
        },
    ],
});

// Stamped with fixed ticks: the effect runs on each state that follows, and a line is told by its tick.
const react = (a: BotAction): Effect | undefined =>
    a.reason === 'ask'
        ? s => ({
              ...s,
              recentDialogs: [{ text: ['Your new task is to kill 42 Hill Giants.'], tick: 1, interfaceId: 1 }],
          })
        : a.reason === 'kill'
          ? s => ({
                ...s,
                gameMessages: [
                    {
                        type: 0,
                        text: "You've completed your task, return to a Slayer Master.",
                        sender: '',
                        tick: 2,
                        fromSelf: false,
                    },
                ],
            })
          : undefined;

describe('v.slayer in a plan', () => {
    test('a phase reads the task the earlier phase heard, and the completion message ends it', async () => {
        const seen: unknown[] = [];
        const def = definePlan({
            name: 'slayer-test',
            phases: [
                phase(asks, {}, { when: v => v.slayer === undefined }),
                phase(
                    kills,
                    {},
                    { when: v => (seen.push(v.slayer?.key), v.slayer?.key === 'hill giants' && v.slayer.left > 0) },
                ),
            ],
            until: v => v.slayer === null,
        });
        const r = await simulatePlan(def, { timeline: [world().build()], react });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('plan until met');
        expect(seen).toEqual(['hill giants']);
        expect(r.events.filter(e => e.type === 'slayer').map(e => e.event)).toEqual(['assigned', 'completed']);
    });
});
