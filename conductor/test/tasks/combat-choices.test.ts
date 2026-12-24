// Table tests of the fight's pure choices: who is already attacking, and what to do about the prayers.
import { describe, expect, test } from 'bun:test';
import { PRAYER_LEVELS } from '../../../sdk/types';
import { npcMaxHit } from '../../lib/combat-data';
import { foodHeal } from '../../lib/food';
import { prayerFlickGuard } from '../../lib/prayer-flick';
import { prayerChoice, type PrayerChoice, safeUnprotected } from '../../tasks/combat/choices';
import { Params } from '../../tasks/combat/params';
import { attackingTarget, pickTarget } from '../../tasks/combat/targets';
import { type World, world } from '../world';

const AT = { x: 2860, z: 9842 };
const params = (extra: Record<string, unknown> = {}) =>
    Params.parse({ target: 'Hellhound', area: { ...AT, radius: 12 }, maxLevelGap: 60, ...extra });
/** `count` Sharks held, a slot each. */
const sharks = (w: World, count: number) => w.inv('Shark', count, { id: 385 });
const me = world().player({ at: AT, hp: 99, maxHp: 99, combatLevel: 126 });
/** With food held, so the no-food level cap is off. */
const armed = sharks(me, 1);
const hound = (w: World, index: number, away: number, attacking = false, extra = {}) =>
    w.npc('Hellhound', AT.x + away, AT.z, {
        index,
        options: ['Attack'],
        combatLevel: 122,
        attacking,
        inCombat: attacking,
        ...extra,
    });

/** The world with a hit just taken. */
const hit = (w: World) => w.player({ inCombat: true, lastDamageTick: 0 });

describe('attackingTarget', () => {
    const free = hound(armed, 1, 1);
    const troll = free.npc('Troll', AT.x + 3, AT.z, { index: 9, options: ['Attack'], attacking: true });
    const cases: [string, World, number | undefined][] = [
        ['nothing faces the bot', free, undefined],
        ['one beside the bot', hound(free, 2, 2, true), 2],
        ['one tiles behind that has hit', hit(hound(free, 2, 5, true)), 2],
        ['one tiles off before any hit, alone', hound(free, 2, 5, true), 2],
        ['one tiles off before any hit, with a player in view', hound(free, 2, 5, true).otherPlayer('Bob'), undefined],
        ['the nearest of two on the bot', hit(hound(hound(free, 2, 5, true), 3, 2, true)), 3],
        ['a dying one still facing the bot', hit(hound(free, 2, 1, true, { healthPercent: 0 })), undefined],
        ['one out of reach', hit(hound(free, 2, 3, true, { reachable: false })), undefined],
        ['another kind, not ours without fightBack', hit(troll), undefined],
    ];
    test.each(cases)('%s', (_name, w, index) => {
        expect<number | undefined>(attackingTarget(w.build(), params({ food: ['Shark'] }))?.index).toBe(index);
    });

    // The Wilderness starts at z 3520 here; the margin reaches 3 tiles south of it.
    const edge = { x: 3100, z: 3510 };
    const modes = {
        visible: params({ food: ['Shark'], targetRange: 'visible' }),
        area: params({ food: ['Shark'] }),
        wilderness: params({ food: ['Shark'], wilderness: true }),
    };
    const facing = (botZ: number, npcZ: number) =>
        hit(
            sharks(me.player({ at: { x: edge.x, z: botZ } }), 1).npc('Hellhound', edge.x, npcZ, {
                index: 4,
                options: ['Attack'],
                combatLevel: 122,
                attacking: true,
            }),
        );
    test.each([
        ['visible', 'beyond reach, clear of the Wilderness margin', 3510, 3515, 4],
        ['visible', 'beyond reach, inside the margin', 3510, 3518, undefined],
        ['visible', 'within reach inside the margin', 3516, 3518, 4],
        ['area', 'beyond reach, inside the margin', 3510, 3518, undefined],
        ['wilderness', 'beyond reach, inside the margin', 3510, 3518, 4],
    ] as const)('%s mode: one %s', (mode, _name, botZ, npcZ, index) => {
        expect<number | undefined>(attackingTarget(facing(botZ, npcZ).build(), modes[mode])?.index).toBe(index);
    });

    test('pickTarget takes the attacker over a nearer free one', () => {
        const p = params({ food: ['Shark'] });
        expect(pickTarget(hit(hound(free, 2, 5, true)).build(), p).target?.index).toBe(2);
        expect(pickTarget(free.build(), p).target?.index).toBe(1);
    });
});

describe('what the server says of food and monsters', () => {
    test('heals and max hits', () => {
        expect([foodHeal('Shark'), foodHeal('tuna'), foodHeal('Coins')]).toEqual([20, 10, 0]);
        // The hardest of the configs of a name.
        expect([npcMaxHit('Hellhound'), npcMaxHit('Chicken')]).toEqual([11, 1]);
        // A hit no melee protection covers is not known.
        expect(npcMaxHit('Aberrant specter')).toBeUndefined();
    });
});

const MELEE = PRAYER_LEVELS.length - 1;
const praying = (w: World, points: number, on = false) => ({
    ...w.build(),
    prayers: { activePrayers: PRAYER_LEVELS.map((_, i) => on && i === MELEE), prayerPoints: points, prayerLevel: 70 },
});
/** Points at 0 are the Prayer level spent: what a potion restores. */
const spent = (w: World) => {
    const state = praying(w, 0);
    return { ...state, skills: state.skills.map(k => (k.name === 'Prayer' ? { ...k, level: 0 } : k)) };
};
describe('prayerChoice', () => {
    const p = params({ prayers: ['Protect from Melee'], flick: 'Protect from Melee', food: ['Shark'] });
    const fed = sharks(me, 5).skill('Prayer', 70);
    const at = (tick: number, on: boolean) => praying(fed.tick(tick), 30, on);
    const cases: [string, ReturnType<typeof praying>, PrayerChoice['kind']][] = [
        ['on', praying(fed, 30, true), 'none'],
        ['off with points', praying(fed, 30), 'turn-on'],
        ['spent, safe with the food held', praying(fed, 0), 'none'],
        ['spent, too little food', praying(sharks(me, 4), 0), 'stop'],
        ['spent, a potion held', spent(fed.inv('Prayer potion(2)', 1, { id: 141 })), 'drink'],
    ];
    test.each(cases)('%s', (_name, state, want) => {
        expect(prayerChoice(state, p).kind).toBe(want);
    });

    test('one that reads off for 3 ticks behind its flick is still landing; one the flick did not click is switched on at once', () => {
        const both = params({
            prayers: ['Protect from Melee', 'Ultimate Strength'],
            flick: 'Protect from Melee',
            food: ['Shark'],
        });
        const flick = prayerFlickGuard(both.prayers, both);
        const op = flick.run(at(10, true), { state: () => at(10, true) } as never, flick.episode()) as Generator;
        for (let r = op.next(); !r.done;) r = op.next({ success: true, kind: 'timeout', state: at(10, true) });
        const off = (tick: number) => {
            const choice = prayerChoice(at(tick, false), both);
            return choice.kind === 'turn-on' ? choice.names : [];
        };
        expect([11, 12, 13].map(off)).toEqual([
            ['Ultimate Strength'],
            ['Ultimate Strength'],
            ['Protect from Melee', 'Ultimate Strength'],
        ]);
    });

    test('a monster whose hit is not known is not fought unprotected', () => {
        const spectres = params({ target: 'Aberrant specter', prayers: ['Protect from Magic'], food: ['Shark'] });
        expect(prayerChoice(praying(fed, 0), spectres).kind).toBe('stop');
        expect(safeUnprotected(praying(fed, 0), spectres)).toBe(false);
    });

    test('losing only a strength prayer is fought on', () => {
        expect(prayerChoice(praying(me, 0), params({ prayers: ['Ultimate Strength'] })).kind).toBe('none');
    });
});
