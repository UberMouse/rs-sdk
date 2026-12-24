// `keepPrayersOn: 'next-fight'` through a plan: the prayer stays on into a fight the next phase takes, and against what
// attacks the bot, and is off after every other end (lib/owed-prayers.ts, tasks/combat.ts onEnd).
import { describe, expect, test } from 'bun:test';
import { z as zod } from 'zod/v4';
import type { BotWorldState } from '../../../sdk/types';
import { prayerActive, PRAYERS, prayerIndex } from '../../actions/prayer';
import { ticks as passTicks } from '../../core/op';
import { definePlan, phase, type Phase, type PlanView } from '../../lib/plan';
import { defineTask } from '../../lib/task';
import { PROTECTION_OFF_PHASE } from '../../lib/plan/own-prayers';
import type { StopCondition } from '../../lib/stop';
import combat from '../../tasks/combat';
import { type React, walking } from '../react';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const MELEE = prayerIndex('Protect from Melee')!;
const { worldX: x, worldZ: z } = world().build().player!;
const FIGHT = {
    target: 'Hill giant',
    skill: 'Attack' as const,
    food: ['Swordfish'],
    area: { x, z, radius: 10 },
    prayers: ['Protect from Melee'],
    flick: 'Protect from Melee' as const,
    keepPrayersOn: 'next-fight' as const,
};
/** Starts in a fight and hands it on, as a flight or a drink does, without fighting. */
const stand = defineTask({
    name: 'stand',
    description: 'test',
    params: zod.object({}),
    startInCombat: () => true,
    handsOver: () => true,
    steps: [
        {
            name: 'stand',
            when: () => true,
            *run() {
                yield* passTicks(3);
                return { done: 'stood' };
            },
        },
    ],
});
/** A click flips the prayer, as on the server. */
const server: React = action => {
    if (action.type !== 'togglePrayer') return undefined;
    const i = action.prayerIndex;
    return s => ({
        ...s,
        prayers: { ...s.prayers, activePrayers: s.prayers.activePrayers.map((v, k) => (k === i ? !v : v)) },
    });
};
/** A giant on the bot from the second tick to `ends`; `also` changes a tick. */
const giant = (ends = 400, also: (s: BotWorldState, i: number) => BotWorldState = s => s) =>
    world()
        .player({ hp: 60, maxHp: 60, combatLevel: 60 })
        .inv('Swordfish', 5, { id: 373, options: [{ text: 'Eat', opIndex: 1 }] })
        .series(500, (w, i) => {
            const on = i > 0 && i < ends;
            const base = w.player({ inCombat: on, lastDamageTick: on ? i : -1 });
            return i < ends
                ? base.npc('Hill giant', x + 1, z, { index: 7, options: ['Attack'], attacking: on, combatLevel: 28 })
                : base;
        })
        .map((s, i) =>
            also({ ...s, prayers: { activePrayers: PRAYERS.map(() => false), prayerPoints: 60, prayerLevel: 60 } }, i),
        );
const ran = (name: string) => (v: PlanView) => v.runs(name) > 0;
const never = () => false;
const since = (n: number) => (v: PlanView) => v.state.tick >= n;
const first = (until = 20, fight: Omit<typeof FIGHT, 'prayers'> & { prayers: string[] } = FIGHT) =>
    phase(combat, fight, { name: 'first', when: v => v.runs('first') === 0, until: since(until) });
interface Play {
    until?: (v: PlanView) => boolean;
    timeline?: BotWorldState[];
    stops?: StopCondition[];
}
const play = (phases: Phase[], { until = ran('last'), timeline = giant(), ...opts }: Play = {}) =>
    simulatePlan(definePlan({ name: 'test-plan', phases, until }), { timeline, react: walking(server), ...opts });
const last = phase(stand, {}, { name: 'last' });
type Played = Awaited<ReturnType<typeof play>>;
const isOn = (r: Played) => prayerActive(r.driver.state(), MELEE);
const names = (r: Played) => r.runs.map(q => q.phase);
/** The run handed the prayer on: its cleanup says so. */
const handed = (r: Played) => JSON.stringify(r.runs[0]!.events).includes('Protect from Melee stays on');
const offs = (r: Played) =>
    r.driver.commands.filter(c => c.type === 'send' && c.action.reason === 'Protect from Melee off').length;

describe("a prayer handed to the plan's next fight", () => {
    test('the next phase fights on: it never goes off between them, and does after the last', async () => {
        const second = phase(combat, FIGHT, { name: 'second', when: v => v.runs('second') === 0, until: since(40) });
        const r = await play([first(), second], { until: ran('second') });
        expect(names(r)).toEqual(['first', 'second', PROTECTION_OFF_PHASE]);
        expect(handed(r)).toBe(true);
        expect(offs(r)).toBe(1);
        expect(isOn(r)).toBe(false);
    });

    test('the next fight goes on with one prayer less: that one goes off, the others stay', async () => {
        const less = { ...FIGHT, prayers: ['Protect from Melee', 'Ultimate Strength'] };
        const three = { ...less, prayers: [...less.prayers, 'Incredible Reflexes'] };
        const second = phase(combat, less, { name: 'second', when: v => v.runs('second') === 0, until: since(40) });
        const r = await play([first(20, three), second], { until: v => v.state.tick > 35 });
        expect(names(r).slice(0, 2)).toEqual(['first', 'second']);
        const sent = r.driver.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
        expect(sent.filter(what => /^Incredible Reflexes (on|off)$/.test(what))).toEqual([
            'Incredible Reflexes on',
            'Incredible Reflexes off',
        ]);
        expect(prayerActive(r.driver.state(), prayerIndex('Incredible Reflexes')!)).toBe(false);
    });

    test('the next phase is refused at its start (supplies short): on while the giant is on the bot, off at the end', async () => {
        const short = phase(
            combat,
            { ...FIGHT, weapon: 'Rune scimitar' },
            { name: 'short', when: v => v.runs('short') === 0, onFail: 'continue' },
        );
        const r = await play([first(), short, last]);
        expect(names(r)).toEqual(['first', 'short', 'last', PROTECTION_OFF_PHASE]);
        expect(r.runs[1]!.result.reason).toContain('Rune scimitar is neither worn');
        expect(handed(r)).toBe(true);
        expect(isOn(r)).toBe(false);
    });

    test('the next phase finds nothing to fight: off', async () => {
        const second = phase(
            combat,
            { ...FIGHT, respawnWaitTicks: 10 },
            { name: 'second', when: v => v.runs('second') === 0, onFail: 'continue' },
        );
        const r = await play([first(), second, last], { timeline: giant(20) });
        expect(names(r)).toContain('second');
        expect(isOn(r)).toBe(false);
    });

    test('the next phase is no fight: on against the giant through it, off in it once nothing attacks', async () => {
        const mid = phase(stand, {}, { name: 'mid', when: v => v.runs('mid') === 0 });
        const r = await play([first(), mid, last]);
        expect(names(r)).toEqual(['first', 'mid', 'last', PROTECTION_OFF_PHASE]);
        expect(handed(r)).toBe(true);
        expect(isOn(r)).toBe(false);
        const quiet = await play([first(), mid, last], { timeline: giant(21) });
        expect(names(quiet)).toEqual(['first', 'mid', 'last']);
        expect(isOn(quiet)).toBe(false);
    });

    test('the plan ends at the hand-over, or in the fight after it: off', async () => {
        const second = phase(combat, FIGHT, { name: 'second' });
        const done = await play([first(), second], { until: ran('first') });
        expect(names(done)).toEqual(['first', PROTECTION_OFF_PHASE]);
        expect(isOn(done)).toBe(false);
        for (const ticks of [15, 19, 20, 21, 22, 23, 24, 25, 30]) {
            const stopped = await play([first(), second], {
                until: never,
                stops: [{ kind: 'ticks', ticks }],
            });
            expect([ticks, isOn(stopped)]).toEqual([ticks, false]);
        }
    });

    test('a phase that fails, a plan with no phase left, a plan that throws: off', async () => {
        const second = (more: object) => phase(combat, { ...FIGHT, ...more }, { name: 'second', when: ran('first') });
        const failed = await play([first(), second({ weapon: 'Rune scimitar' })], { until: never });
        expect(failed.result.status).toBe('failed');
        expect(isOn(failed)).toBe(false);
        const none = await play([first()], { until: never });
        expect(none.result).toMatchObject({ status: 'failed', code: 'no-phase' });
        expect(isOn(none)).toBe(false);
        let asked = 0;
        const thrown = await play(
            [
                first(),
                phase(combat, FIGHT, {
                    name: 'second',
                    when: v => {
                        if (v.runs('first') > 0 && ++asked > 1) throw new Error('boom');
                        return v.runs('first') > 0;
                    },
                }),
            ],
            { until: never },
        );
        expect(thrown.result.status).toBe('error');
        expect(handed(thrown)).toBe(true);
        expect(isOn(thrown)).toBe(false);
    });

    test('a level-up box open at the hand-over changes nothing; a kept quest dialog is refused with it', async () => {
        const box = world().dialog({ text: 'Hello there.' }).build().dialog;
        const open = giant(400, (s, i) => (i >= 19 && i < 23 ? { ...s, dialog: box } : s));
        expect(isOn(await play([first(), last], { timeline: open }))).toBe(false);
        expect(() => combat.params.parse({ ...FIGHT, stopOnDialog: true })).toThrow('stopOnDialog');
    });

    test('a death, where the server has it off: nothing is clicked on again', async () => {
        const dead = giant(20, (s, i) =>
            i >= 20
                ? { ...s, player: { ...s.player!, hp: i < 23 ? 0 : 60, isDead: i < 23, respawnCount: i < 23 ? 0 : 1 } }
                : s,
        );
        const r = await play([first(60), last], { timeline: dead });
        expect(isOn(r)).toBe(false);
    });
});

/** The two buttons of the combat tab. */
const clicks: React = a =>
    a.type === 'clickComponent' && (a.componentId === 150 || a.componentId === 151)
        ? s => ({ ...s, autoRetaliateEnabled: a.componentId === 150 })
        : undefined;

describe('auto-retaliate where a Magic fight goes on in the next phase', () => {
    const CASTS = {
        target: 'Hill giant',
        skill: 'Magic' as const,
        spell: 'Wind Strike' as const,
        food: ['Swordfish'],
        area: { x, z, radius: 10 },
    };
    const mage = giant(400, s => {
        const { inventory, skills } = world()
            .skill('Magic', 40)
            .inv('Air rune', 50, { id: 556 })
            .inv('Mind rune', 50, { id: 558 })
            .build();
        return { ...s, autoRetaliateEnabled: true, inventory: [...s.inventory, ...inventory], skills };
    });
    const casting = phase(combat, CASTS, { name: 'first', when: v => v.runs('first') === 0, until: since(20) });
    const played = async (second: Phase) => {
        const r = await simulatePlan(definePlan({ name: 'test-plan', phases: [casting, second], until: ran('last') }), {
            timeline: mage,
            react: walking(clicks),
        });
        return r.driver.commands.flatMap(c =>
            c.type === 'send' && c.action.reason?.startsWith('auto retaliate') ? [c.action.reason] : [],
        );
    };

    test('another Magic phase finds it off: no swing in place of its first cast', async () => {
        const sent = await played(phase(combat, CASTS, { name: 'last', until: since(40) }));
        expect(sent).toEqual(['auto retaliate off', 'auto retaliate on']);
    });

    test('a phase of another kind turns it on itself', async () => {
        expect(await played(last)).toEqual(['auto retaliate off', 'auto retaliate on']);
    });
});
