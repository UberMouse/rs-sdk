// The crafting task's Entrana glass loop (`method: 'glass'`): the lap's steps, its refusals and its limits.
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { isSkillMenu } from '../../actions/dismiss';
import type { Effect } from '../../core/drivers/timeline';
import crafting from '../../tasks/crafting';
import { blowing, SEAWEED_GIVE_UP_TICKS, SEAWEED_TOUR } from '../../tasks/crafting/glass';
import { walking } from '../react';
import { logged, simulate, type Simulation } from '../simulate';
import { attackedFrom, type World, world } from '../world';

const ID: Record<string, number> = {
    Seaweed: 401,
    'Soda ash': 1781,
    Bucket: 1925,
    'Bucket of sand': 1783,
    'Molten glass': 1775,
    'Unpowered orb': 567,
    'Glassblowing pipe': 1785,
};
const MENU = ['Beer Glass', 'Vial', 'Orb'].flatMap(p => ['Make X', 'Make 10', 'Make 5', `\\n\\n\\n\\n${p}`]);
const RANGE = { x: 2822, z: 3351 };
const SAND = { x: 2816, z: 3341 };
const FURNACE = { x: 2833, z: 3351 };
const RESPAWN_TICKS = 40;

const count = (s: BotWorldState, name: string) =>
    s.inventory.filter(i => i.name.toLowerCase() === name.toLowerCase()).reduce((n, i) => n + i.count, 0);
const bump = (s: BotWorldState, name: string, delta: number) =>
    world(s)
        .inv(name, Math.max(0, count(s, name) + delta), { id: ID[name] })
        .build();

/** The island's effects of the bot's sends, on a world that otherwise stands still. */
function island() {
    return (action: BotAction, state: BotWorldState): Effect | undefined => {
        const name = (slot: number) => state.inventory.find(i => i.slot === slot)?.name ?? '';
        if (action.type === 'pickupItem') {
            const at = `${action.x},${action.z}`;
            const back = state.tick + RESPAWN_TICKS;
            return s => ({
                ...bump(s, 'Seaweed', 1),
                groundItems: s.tick < back ? s.groundItems.filter(g => `${g.x},${g.z}` !== at) : s.groundItems,
            });
        }
        if (action.type === 'useItemOnLoc') {
            const used = name(action.itemSlot);
            if (used === 'Seaweed') return s => bump(bump(s, 'Seaweed', -1), 'Soda ash', 1);
            if (used === 'Bucket') return s => bump(bump(s, 'Bucket', -1), 'Bucket of sand', 1);
            if (used === 'Bucket of sand')
                return s =>
                    bump(bump(bump(bump(s, 'Bucket of sand', -1), 'Soda ash', -1), 'Molten glass', 1), 'Bucket', 1);
        }
        if (action.type === 'closeModal')
            return s => (isSkillMenu(s.dialog) ? world(s).dialog(false).build() : { ...s });
        if (action.type === 'useItemOnItem') return s => world(s).dialog({ options: MENU }).build();
        if (action.type === 'clickDialogOption') {
            const clicked = state.tick;
            const n = count(state, 'Molten glass');
            return s => {
                const done = Math.min(n, Math.floor((s.tick - clicked) / 3));
                const closed = isSkillMenu(s.dialog) ? world(s).dialog(false).build() : s;
                return bump(bump(closed, 'Molten glass', -done), 'Unpowered orb', done);
            };
        }
        if (action.type === 'dropItem') {
            const dropped = name(action.slot);
            return dropped ? s => bump(s, dropped, -1) : undefined;
        }
        return undefined;
    };
}

const patch = ({ seaweed = true, stations = true } = {}) => {
    let w = world()
        .player({ at: { x: 2807, z: 3383 }, hp: 99 })
        .skill('Crafting', 46, 0)
        .skill('Hitpoints', 99, 0)
        .inv('Glassblowing pipe', 1, { id: 1785 })
        .inv('Bucket', 8, { id: 1925 });
    if (stations)
        w = w
            .loc('Range', RANGE.x, RANGE.z)
            .loc('Sand pit', SAND.x, SAND.z)
            .loc('Furnace', FURNACE.x, FURNACE.z, { id: 2781 });
    for (const t of seaweed ? SEAWEED_TOUR : []) w = w.ground('Seaweed', t.x, t.z, 1, { id: 401 });
    return w;
};
const run = (w: World, params: Record<string, unknown> = { method: 'glass', laps: 1 }, carry = false) =>
    simulate(crafting, {
        params,
        timeline: w.series(1),
        react: walking(island()),
        ...(carry && { carry: blowing() }),
    });
const sent = (r: Simulation, prefix: string) => r.sends.filter(s => s.startsWith(prefix));

describe('crafting glass: a lap', () => {
    test('picks the eight spawns, cooks, fills, smelts and blows, then ends at the lap count', async () => {
        const r = await run(patch());
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('glass-finish: made and blew the glass of 1 laps');
        expect(sent(r, 'take Seaweed')).toHaveLength(8);
        expect(sent(r, 'use Seaweed on Range')).toHaveLength(8);
        expect(sent(r, 'use Bucket on Sand pit')).toHaveLength(8);
        expect(sent(r, 'use Bucket of sand on Furnace')).toHaveLength(8);
        expect(r.result.inventoryDelta).toEqual({});
        expect(r.result.diagnostics).toEqual({ laps: 1 });
    });

    test('with the phase carrying, the orbs are blown and dropped on the walk back to the seaweed', async () => {
        const r = await run(patch(), { method: 'glass', laps: 2 }, true);
        expect(r.result.status).toBe('done');
        expect(sent(r, 'take Seaweed')).toHaveLength(16);
        // The first lap's glass is blown on the way back; only the last lap's, at the end, standing.
        const second = r.sends.indexOf('take Seaweed', r.sends.indexOf('use Bucket of sand on Furnace'));
        expect(r.sends.slice(0, second)).toContain('use Glassblowing pipe on Molten glass');
    });

    test('takes the spawns in tour order', async () => {
        const r = await run(patch());
        const takes = r.commands.flatMap(c =>
            c.type === 'send' && c.action.type === 'pickupItem' ? [`${c.action.x},${c.action.z}`] : [],
        );
        expect(takes).toEqual(SEAWEED_TOUR.map(t => `${t.x},${t.z}`));
    });

    test('resumes a lap the pack is in the middle of', async () => {
        const r = await run(patch().inv('Soda ash', 8, { id: 1781 }));
        expect(sent(r, 'take Seaweed')).toEqual([]);
        expect(sent(r, 'use Bucket on Sand pit')).toHaveLength(8);
    });
});

const refused = async (w: World, reason: RegExp) => {
    const r = await run(w);
    expect(r.result.status).toBe('failed');
    expect(r.result.reason).toMatch(reason);
    expect(r.sends).toEqual([]);
};
describe('crafting glass: refusals and limits', () => {
    test('below Crafting 46', () => refused(patch().skill('Crafting', 45, 0), /unpowered orb/));
    test('below 30 Hitpoints', () => refused(patch().skill('Hitpoints', 29, 0), /30 Hitpoints for the bear/));
    test('off Entrana', () => refused(patch().player({ at: { x: 3047, z: 3236 } }), /not on Entrana/));
    test('without the pipe', () => refused(patch().inv('Glassblowing pipe', 0), /no glassblowing pipe/));
    test('without a bucket', () => refused(patch().inv('Bucket', 0), /no bucket/));

    test('gives up when no seaweed comes up', async () => {
        const r = await run(patch({ seaweed: false }));
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(`pick: no reachable seaweed nearby for ${(SEAWEED_GIVE_UP_TICKS * 400) / 1000}s`);
    });

    test('seaweed rivals keep taking is waited for, long past one respawn', async () => {
        const BACK = 900;
        const bare = patch({ seaweed: false }).otherPlayer('Rival', 7).build();
        const up = patch().build().groundItems;
        const timeline = Array.from({ length: BACK + 60 }, (_, i) => ({
            ...bare,
            tick: bare.tick + i,
            groundItems: i < BACK ? [] : up,
        }));
        const r = await simulate(crafting, {
            params: { method: 'glass', laps: 1 },
            timeline,
            react: walking(island()),
            stops: [{ kind: 'ticks', ticks: BACK + 50 }],
        });
        expect(r.result.reason).toBe(`reached ${BACK + 50} ticks`);
        expect(r.sends.some(s => /seaweed/i.test(s))).toBe(true);
    });

    test('a station missing fails after the streak', async () => {
        const r = await run(patch({ stations: false }).inv('Soda ash', 8, { id: 1781 }));
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/^fill: 4 glass steps in a row failed/);
        expect(logged(r)).toEqual([]);
    });
});

const attacked = (w: World, i: number) => attackedFrom(w, i);
const glassRun = (timeline: BotWorldState[], react = island()) =>
    simulate(crafting, { params: { method: 'glass', laps: 1 }, timeline, react: walking(react) });

describe('crafting glass: guards', () => {
    test('attacked at the seaweed mid-lap, the lap still finishes', async () => {
        const r = await glassRun(patch().autoRetaliate(false).series(12, attacked));
        expect(r.result.reason).toBe('glass-finish: made and blew the glass of 1 laps');
    });

    test('a run that starts in combat is not refused', async () => {
        const r = await glassRun(patch().series(5, (w, i) => attackedFrom(w, i + 3)));
        expect(r.result.reason).toBe('glass-finish: made and blew the glass of 1 laps');
    });

    test('pottery attacked off Entrana still ends attacked', async () => {
        const wheel = world()
            .player({ at: { x: 3086, z: 3408 } })
            .skill('Crafting', 1, 0)
            .loc("Potter's Wheel", 3087, 3409)
            .loc('Pottery Oven', 3084, 3407)
            .inv('Soft clay', 2, { id: 1761 })
            .autoRetaliate(false);
        const r = await simulate(crafting, { params: {}, timeline: wheel.series(10, attacked) });
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('attacked');
    });

    test('low HP with no food under attack fails', async () => {
        const r = await glassRun(
            patch().series(8, (w, i) => (i >= 5 ? attackedFrom(w, i).player({ hp: 5, maxHp: 99 }) : w)),
        );
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/^interrupt:low-hp: hp 5\/99 at .*, no food$/);
    });

    test('a level-up dialog during the smelt is cleared and the lap finishes', async () => {
        const base = island();
        let opened = false;
        let dismissed = false;
        const r = await glassRun(patch().series(1), (action, state) => {
            if (action.type === 'clickDialogOption' && !dismissed && opened) {
                dismissed = true;
                return s => ({ ...s });
            }
            const effect = base(action, state);
            if (opened || action.type !== 'useItemOnLoc' || !action.reason.includes('Furnace') || !effect)
                return effect;
            opened = true;
            return s => {
                const next = effect(s);
                return dismissed
                    ? next
                    : world(next)
                          .dialog({ options: ['Click here to continue'] })
                          .build();
            };
        });
        expect(r.sends).toContain('continue dialog');
        expect(r.result.reason).toBe('glass-finish: made and blew the glass of 1 laps');
    });
});

describe('crafting glass: dead ends', () => {
    test('a full pack with no room for seaweed', async () => {
        let w = patch();
        for (let i = 0; i < 19; i++) w = w.inv(`Junk ${i}`, 1, { id: 9000 + i });
        const r = await run(w);
        expect(r.result.reason).toBe('pick: inventory full: no room for seaweed');
    });

    test('glass that can be neither blown nor dropped', async () => {
        // The make menu never opens: the queue gives the make up, and there is no orb to drop.
        const r = await simulate(crafting, {
            params: { method: 'glass', laps: 1 },
            timeline: patch().inv('Molten glass', 3, { id: 1775 }).series(1),
            react: walking(() => undefined),
        });
        expect(r.result.reason).toBe('blow: cannot blow or drop the 3 glass and orbs held');
    });
});
