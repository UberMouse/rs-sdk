import { expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { clientClock, clientSince, UNSEEN_DEATH_MESSAGE } from '../../lib/client-clock';
import { diedSince } from '../../lib/interrupts';
import { type World, world } from '../world';

const TICK = 400;
/** A clock fed one state a call, `ms` after the last; what its pin was given. */
function clock() {
    let now = 0;
    const pinned: BotWorldState[] = [];
    const c = clientClock(
        s => (pinned.push(s), s),
        () => now,
    );
    const see = (w: World, ms = TICK, more: Partial<BotWorldState> = {}) => {
        now += ms;
        return c.read({ ...w.build(), ...more });
    };
    return { c, see, pinned };
}
const at = (tick: number, hp = 90) => world().tick(tick).player({ hp, maxHp: 95 });
/** A client that has shown ticks 70 to 83. */
const played = () => {
    const f = clock();
    for (let t = 70; t <= 83; t++) f.see(at(t), TICK, { revision: t });
    return f;
};

test("a new client's ticks go on from the last by the time that passed", () => {
    const { c, see } = played();
    expect(see(at(2, 25), 14_800, { revision: 1 })).toMatchObject({ tick: 83 + 37, player: { hp: 25 } });
    expect(c).toMatchObject({ replaced: 1, missed: 37 });
    expect(see(at(3, 20), TICK, { revision: 2 }).tick).toBe(121);
    expect(clientSince(see(at(4), TICK, { revision: 3 }))).toBe(120);
    // and one after that
    expect(see(at(2), 4_000, { revision: 1 }).tick).toBe(132);
    expect(c.replaced).toBe(2);
});

test('by at least what it has counted itself', () => {
    expect(played().see(at(20), 800).tick).toBe(103);
});

test('one that takes over from a client hardly older is told by its publications', () => {
    const { c, see } = clock();
    see(at(1), 0, { revision: 9 });
    expect(see(at(2), 4_000, { revision: 1 }).tick).toBe(11);
    expect(c.replaced).toBe(1);
});

test('one as old as the last was when it went is told by a number given twice', () => {
    const { c, see } = played();
    see(at(2, 60), 4_000, { revision: 1 });
    expect(c.replaced).toBe(1);
    // a second one, at the first's tick and number
    const s = see(at(2, 40), 4_000, { revision: 1 });
    expect(s).toMatchObject({ tick: 93 + 10, player: { hp: 40 } });
    expect(c.replaced).toBe(2);
});

test('a state that comes late or twice changes nothing, and what remembers states is not shown it', () => {
    const { c, see, pinned } = played();
    const last = see(at(84), TICK, { revision: 84 });
    const given = pinned.length;
    expect(see(at(80), 100, { revision: 80 })).toBe(last);
    expect(see(at(84), 100, { revision: 84 })).toBe(last);
    expect(pinned).toHaveLength(given);
    expect(c.replaced).toBe(0);
    expect(see(at(85), 200, { revision: 85 }).tick).toBe(85);
});

test("a late state of the last client changes nothing in the new one's time either", () => {
    const { c, see } = played();
    const first = see(at(2), 4_000, { revision: 1 });
    expect(see(at(83), 10, { revision: 83 })).toBe(first);
    expect(c.replaced).toBe(1);
});

test("a new client's states count from the first with the login complete", () => {
    const { c, see } = played();
    const last = see(at(84), TICK, { revision: 84 });
    expect(see(at(1), 4_000, { revision: 1, player: null })).toBe(last);
    expect(see(at(2, 0).player({ hp: 0, maxHp: 0 }), TICK, { revision: 2 })).toBe(last);
    expect(see(at(3), TICK, { revision: 3, inGame: false })).toBe(last);
    expect(c.replaced).toBe(0);
    expect(see(at(4), TICK, { revision: 4 }).tick).toBe(84 + 13);
});

test('every tick and count in the state moves with it; what never happened stays so', () => {
    const { see } = played();
    const old = at(84).build();
    see(at(84), TICK, {
        revision: 84,
        player: { ...old.player!, lifeId: 3, respawnCount: 2 },
        opFeedback: { mapFlagUnsetCount: 7, lastMapFlagUnsetTick: 80, opRejectedCount: 5, lastOpRejectedTick: 80 },
    });
    const fast = { tick: 5, prayerIndices: [14] };
    const w = at(5).npc('Goblin', 3223, 3219).message('hello').hit(1).recentDialog(['hi']);
    const raw = w.build();
    const s = see(w, 4_000, {
        revision: 4,
        player: { ...raw.player!, lifeId: 1, combat: { ...raw.player!.combat, lastDamageTick: 4 } },
        nearbyNpcs: raw.nearbyNpcs.map((n, i) => ({ ...n, lastCombatTick: i ? null : 3 })),
        gameMessages: raw.gameMessages.map(m => ({ ...m, tick: 5, observationId: 4 })),
        opFeedback: { mapFlagUnsetCount: 1, lastMapFlagUnsetTick: 4, opRejectedCount: 1, lastOpRejectedTick: -1 },
        fastKbdAttackTick: 5,
        fastKbdPrayerOn: fast,
        fastKbdPrayerOff: fast,
    });
    const by = 89;
    expect(s).toMatchObject({
        tick: 5 + by,
        revision: 88,
        player: { lifeId: 3, respawnCount: 2, lastDeathTick: null, combat: { lastDamageTick: 4 + by } },
        nearbyNpcs: [{ lastCombatTick: 3 + by }],
        gameMessages: [{ tick: 5 + by, observationId: 88 }],
        opFeedback: { mapFlagUnsetCount: 8, lastMapFlagUnsetTick: 4 + by, opRejectedCount: 6, lastOpRejectedTick: -1 },
        fastKbdAttackTick: 5 + by,
        fastKbdPrayerOn: { tick: 5 + by, prayerIndices: [14] },
        fastKbdPrayerOff: { tick: 5 + by, prayerIndices: [14] },
    });
    expect(s.combatEvents.map(e => e.tick)).toEqual(raw.combatEvents.map(e => e.tick + by));
    expect(s.recentDialogs.map(d => d.tick)).toEqual(raw.recentDialogs.map(d => d.tick + by));
});

test.each([1, 2])('a death while no client was there is told as the server tells one, by client %d after it', nth => {
    const { see } = played();
    const geared = at(84)
        .player({ at: { x: 3424, z: 3541, level: 1 } })
        .inv('Shark', 5, { id: 385 })
        .inv('Nose peg', 1, { id: 4168 });
    see(geared.inv('Rune scimitar', 1, { id: 1333 }), TICK, { revision: 84 });
    // the pack comes a tick after the login
    const home = at(2).player({ at: { x: 3221, z: 3218, level: 0 } });
    if (nth === 2) see(home, 40_000, { revision: 2 });
    const first = see(home, 40_000, { revision: 1 });
    expect(diedSince(first, 0)).toBe(false);
    const s = see(home.tick(3).inv('Rune scimitar', 1, { id: 1333 }), TICK, { revision: 2 });
    expect(s.gameMessages).toMatchObject([{ text: UNSEEN_DEATH_MESSAGE, tick: s.tick }]);
    expect(diedSince(s, first.tick)).toBe(true);
});

const pack = (w: World) => w.inv('Shark', 5, { id: 385 }).inv('Rune scimitar', 1, { id: 1333 });
test('a walk to Lumbridge with the same pack is no death', () => {
    const { see } = played();
    see(pack(at(84).player({ at: { x: 3250, z: 3230 } })), TICK, { revision: 84 });
    const s = see(pack(at(2).player({ at: { x: 3221, z: 3218 } })), 9_000, { revision: 1 });
    expect(s.gameMessages).toEqual([]);
});
