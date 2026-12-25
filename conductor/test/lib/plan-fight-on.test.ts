// A phase run that ends done in a fight: whether the next phase gets it at once (lib/plan/fight-on.ts) or it is waited out.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { ticks } from '../../core/op';
import { ESCAPE_PHASE } from '../../lib/plan/escape';
import { definePlan, phase, type PhaseOptions, type PlanDef } from '../../lib/plan';
import { defineTask } from '../../lib/task';
import combatTask from '../../tasks/combat';
import drinkTask from '../../tasks/drink';
import prayerTask from '../../tasks/prayer';
import travelTask from '../../tasks/travel';
import { walking } from '../react';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const AT = { x: 3222, z: 3218 };
const calm = world().player({ hp: 30, maxHp: 40, inCombat: false, at: AT });
/** Two ticks of work, then done with a code. */
const task = (name: string, inCombat: boolean) =>
    defineTask({
        name,
        description: 'test',
        params: z.object({}),
        startInCombat: () => inCombat,
        keepGoingWithoutFood: () => true,
        outcomes: { full: 'The pack is full.' },
        steps: [
            {
                name: 'go',
                when: () => true,
                *run() {
                    yield* ticks(2);
                    return { done: 'went', code: 'full' };
                },
            },
        ],
    });
const work = task('work', false);
const fighter = task('fighter', true);
const quiet = task('quiet', false);
const once = (name: string): PhaseOptions => ({ when: v => v.runs(name) === 0, name });

/** Hit from tick 1 to 40 by a Goblin beside the bot; `own`: the one the bot fights. */
const fight = ({ hp = 30, own = false, npc = true, food = 0 } = {}) =>
    calm.series(400, (w, i) => {
        if (i < 1 || i > 40) return w;
        const hit = w.player({ hp, inCombat: true, lastDamageTick: i }).inv('Trout', food);
        if (!npc) return hit;
        const beside = hit.npcBeside('Goblin', { index: 3, options: ['Attack'], attacking: true });
        return own ? beside.fighting(3) : beside;
    });
/** The bot fights a Goblin that does not hit back, until tick 40. */
const aimed = calm.series(400, (w, i) =>
    i < 1 || i > 40
        ? w
        : w
              .player({ inCombat: true })
              .npcBeside('Goblin', { index: 3, options: ['Attack'] })
              .fighting(3),
);
const wearing = (...worn: { name: string; id: number }[]) =>
    fight({ own: true }).map(s =>
        world(s)
            .equipment(...worn)
            .build(),
    );
const play = (def: PlanDef, timeline = fight()) => simulatePlan(def, { timeline, react: walking() });
const first = async (def: PlanDef, timeline = fight()) => (await play(def, timeline)).runs[0]!.result.reason;
const plan = (...phases: PlanDef['phases']) =>
    definePlan({ name: 'test-fight-on', phases, until: v => v.state.tick > 60 });
const away = (to: Partial<PhaseOptions> = {}) =>
    phase(travelTask, { to: { x: 3200, z: 3218 }, flee: true }, { ...once('away'), ...to });
/** Work in a fight, a dose, and a phase that fights on. */
const dose = (to: Partial<PhaseOptions>) =>
    plan(
        phase(work, {}, once('work')),
        phase(drinkTask, { potions: ['Super attack'] }, { ...once('drink'), ...to }),
        phase(fighter, {}, once('fighter')),
    );
const WAITED = 'fight settled in';

/** Fighting its own Goblin at the walk's start: `combat` cut by its `until` mid-fight. */
const cut = (params: object, next = away(), timeline = fight({ own: true })) => {
    const fighting = timeline.map(s => world(s).skill('Magic', 50).inv('Mind rune', 100).inv('Air rune', 200).build());
    const goblins = { target: 'Goblin', area: { ...AT, radius: 10 }, ...params };
    const def = plan(
        phase(combatTask, goblins, {
            name: 'fight',
            when: v => v.runs('fight') === 0,
            until: v => v.state.tick >= 5,
        }),
        next,
    );
    return first(def, fighting);
};

describe('a phase that ends done in a fight', () => {
    test('goes on at once when the next phase can start in combat', async () => {
        const r = await play(plan(phase(work, {}, once('work')), phase(fighter, {}, once('fighter'))));
        expect(r.runs.map(x => x.phase).slice(0, 2)).toEqual(['work', 'fighter']);
        expect(r.runs[0]!.result.reason).toBe('go: went');
        expect(r.runs[1]!.result.reason).not.toContain('under attack');
    });

    test('is waited out when the next phase cannot, when none applies and when the plan is over', async () => {
        const starts = phase(work, {}, once('work'));
        const takes = phase(fighter, {}, once('fighter'));
        expect(await first(plan(starts, phase(quiet, {}, once('quiet')), takes))).toContain(WAITED);
        expect(await first(plan(starts))).toContain(WAITED);
        const over = definePlan({ name: 'test-over', phases: [starts, takes], until: v => v.runs('work') > 0 });
        expect(await first(over)).toContain(WAITED);
        const unmet = definePlan({
            name: 'test-unmet',
            phases: [starts, takes],
            requires: { nothing: v => v.runs('work') === 0 },
        });
        expect(await first(unmet)).toContain(WAITED);
    });

    test('waited out, it goes on as soon as the next phase can start: who attacks shows only later', async () => {
        const shows = defineTask({ ...fighter, name: 'shows', startInCombat: (_, s) => s.tick >= 8 });
        const r = await play(plan(phase(work, {}, once('work')), phase(shows, {}, once('shows'))));
        expect(r.runs.map(x => x.phase).slice(0, 2)).toEqual(['work', 'shows']);
        expect(r.runs[0]!.result.reason).toMatch(/^go: went; fight handed over after \d ticks$/);
        expect(r.runs[1]!.result.reason).not.toContain('under attack');
    });

    test('a teleport is not cast again for the hit that landed with the bot, wherever it has moved to since', async () => {
        const cast = defineTask({ ...work, name: 'teleport', startInCombat: () => true });
        // As Slayer's: wanted while attacked, but at the landing spot itself. It lands there on tick 2 and has moved on by tick 6.
        const leave = phase(cast, {}, { name: 'leave', when: v => v.x !== AT.x && !!v.state.player?.combat.inCombat });
        const timeline = fight().map((s, i) => {
            const x = i < 2 ? AT.x + 40 : i < 6 ? AT.x : AT.x - 5;
            return world(s)
                .player({ at: { x, z: AT.z }, inCombat: i <= 40 })
                .build();
        });
        const r = await play(plan(leave), timeline);
        expect(r.runs.map(x => x.phase)).toEqual(['leave']);
        expect(r.runs[0]!.result.reason).toContain(WAITED);
    });

    test('is waited out before a prayer, which leaves the fight as it is', async () => {
        const next = phase(prayerTask, { off: ['Protect from Melee'] }, once('prayer'));
        expect(await first(plan(phase(work, {}, once('work')), next))).toContain(WAITED);
    });

    test('is not waited out before a dose that is due at once, and the fight goes on after it', async () => {
        const held = fight({ own: true }).map(s => world(s).inv('Super attack(3)', 1, { id: 145 }).build());
        expect(await first(dose({}), held)).toContain(WAITED);
        const r = await play(dose({ atOnce: () => true, onFail: 'continue' }), held);
        expect(r.runs[0]!.result.reason).toBe('go: went');
        expect(r.runs.map(x => x.phase).slice(0, 3)).toEqual(['work', 'drink', 'fighter']);
    });

    test('before a walk away: waited out only while the bot wins its own fight above the eat line', async () => {
        const def = plan(phase(work, {}, once('work')), away());
        expect(await first(def, fight({ own: true }))).toContain(WAITED);
        expect(await first(def, fight({ own: false }))).toBe('go: went');
        // the last hit lingers (a guard's knockout, a dead monster): nothing is being won
        expect(await first(def, fight({ npc: false }))).toBe('go: went');
        expect(await first(def, fight({ own: true, hp: 8, food: 0 }))).toBe('go: went');
    });

    test('before a walk away that is due at once: not waited out, the bot winning or not', async () => {
        const [due, notDue] = [true, false].map(at => plan(phase(work, {}, once('work')), away({ atOnce: () => at })));
        expect(await first(notDue!, fight({ own: true }))).toContain(WAITED);
        const r = await play(due!, fight({ own: true }));
        expect(r.runs[0]!.result.reason).toBe('go: went');
        expect(r.runs.map(x => x.phase).slice(0, 2)).toEqual(['work', 'away']);
    });

    test('before a walk away: not waited out with a bow that has nothing to shoot', async () => {
        const def = plan(phase(work, {}, once('work')), away());
        const bow = { name: 'Magic shortbow', id: 861 };
        expect(await first(def, wearing(bow))).toBe('go: went');
        expect(await first(def, wearing(bow, { name: 'Iron arrow', id: 884 }))).toContain(WAITED);
        expect(await first(def, wearing({ name: 'Rune scimitar', id: 1333 }))).toContain(WAITED);
    });

    test('the next phase is chosen on the view its selection will read: runs, last, its code and the counts', async () => {
        const def = plan(
            phase(work, {}, { ...once('work'), counts: r => (r.status === 'done' ? ['worked'] : []) }),
            phase(
                fighter,
                {},
                {
                    name: 'fighter',
                    when: v =>
                        v.runs('fighter') === 0 &&
                        v.last?.code === 'full' &&
                        v.lastDone('work') &&
                        v.count('worked') === 1,
                },
            ),
        );
        const r = await play(def);
        expect(r.runs.map(x => x.phase).slice(0, 2)).toEqual(['work', 'fighter']);
        expect(r.runs[0]!.result.reason).toBe('go: went');
    });

    test('is waited out when a predicate throws, which the selection then reports', async () => {
        const def = plan(
            phase(work, {}, once('work')),
            phase(fighter, {}, { when: v => v.runs('work') > 0 && v.runs('nowhere') > 0 }),
        );
        const r = await play(def);
        expect(r.runs[0]!.result.reason).toContain(WAITED);
        expect(r.result).toMatchObject({ status: 'error' });
        expect(r.result.reason).toContain('no phase "nowhere"');
    });

    test('a phase the next selection skips is not the one looked at', async () => {
        const broken = defineTask({
            name: 'broken',
            description: 'test',
            params: z.object({}),
            startInCombat: () => true,
            steps: [
                {
                    name: 'go',
                    when: () => true,
                    *run() {
                        yield* ticks(1);
                        return { fail: 'no' };
                    },
                },
            ],
        });
        const look = defineTask({
            name: 'look',
            description: 'test',
            params: z.object({}),
            observes: true,
            startInCombat: () => true,
            steps: [
                {
                    name: 'go',
                    when: () => true,
                    *run() {
                        yield* ticks(2);
                        return { done: 'seen' };
                    },
                },
            ],
        });
        const r = await play(
            plan(
                phase(look, {}, { name: 'look', when: v => v.lastFailed('broken') && v.runs('look') === 0 }),
                phase(broken, {}, { name: 'broken', onFail: 'continue', maxFails: 9 }),
                phase(quiet, {}, once('quiet')),
            ),
        );
        expect(r.runs.map(x => x.phase).slice(0, 3)).toEqual(['broken', 'look', 'quiet']);
        expect(r.runs[1]!.result.reason).toContain(WAITED);
    });

    describe("before a walk away from the bot's own fight, after a combat phase", () => {
        test('a run that cast a spell is not waited out: the bot no longer hits back', async () => {
            expect(await cut({ skill: 'Magic', spell: 'Wind Strike' })).toBe('until met');
        });

        test('nor before a walk that takes no fight, while nothing attacks the bot; a bank or the gear for the next one waits', async () => {
            const cast = { skill: 'Magic', spell: 'Wind Strike' };
            const walk = phase(travelTask, { to: { x: 3200, z: 3218 } }, once('walk'));
            expect(await cut(cast, walk, aimed)).toBe('until met');
            expect(await cut(cast, walk)).toContain(WAITED);
            expect(await cut({ skill: 'Strength' }, walk, aimed)).toContain(WAITED);
            expect(await cut(cast, phase(quiet, {}, once('quiet')), aimed)).toContain(WAITED);
        });

        test('an attacker that comes as the walk begins: got away from or walked on from, never back to the old fight', async () => {
            const blast = {
                target: 'Goblin',
                area: { ...AT, radius: 10 },
                skill: 'Magic' as const,
                spell: 'Wind Strike' as const,
            };
            const def = plan(
                phase(combatTask, blast, { ...once('fight'), until: v => v.state.tick >= 5 }),
                phase(travelTask, { to: { x: 3190, z: 3218 } }, { ...once('walk'), when: v => !v.lastDone('walk') }),
            );
            const runs = async (from: number) => {
                const timeline = aimed.map((s, i) => {
                    const w = world(s).skill('Magic', 50).inv('Mind rune', 100).inv('Air rune', 200);
                    const hit = i >= from && i <= 40;
                    return (
                        hit
                            ? w
                                  .fighting(false)
                                  .player({ inCombat: true, lastDamageTick: i })
                                  .npcBeside('Mountain Troll', { index: 9, attacking: true })
                            : w
                    ).build();
                });
                const r = await play(def, timeline);
                const sends = r.driver.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
                expect(sends.filter(x => /Goblin/.test(x))).toHaveLength(1);
                expect(r.runs[0]!.result.reason).toBe('until met');
                return r.runs.slice(0, 3).map(x => x.phase);
            };
            // On the tick between the two runs, the engine refuses the walk.
            expect(await runs(6)).toEqual(['fight', 'walk', ESCAPE_PHASE]);
            for (const from of [7, 9, 12]) expect((await runs(from)).slice(0, 2)).toEqual(['fight', 'walk']);
        });

        test('a melee run is', async () => {
            expect(await cut({ skill: 'Strength' })).toContain(WAITED);
        });
    });
});
