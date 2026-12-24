// The Death Plateau plan's way up: the secret path, with Protect from Missiles only on the stretch near the Thrower
// Trolls, and the teleport-first start.
import { describe, expect, test } from 'bun:test';
import { prayerIndex } from '../../actions/prayer';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/death-plateau';
import { countOf } from '../stock';

const MISSILES = prayerIndex('Protect from Missiles') ?? -1;

interface Opts {
    x: number;
    z: number;
    quest?: 'none' | 'started';
    held?: Record<string, number>;
    missiles?: boolean;
    messages?: string[];
    supplied?: boolean;
    /** Priest in Peril is done. */
    priest?: boolean;
    /** Phases that ran and failed, once each time they are named. */
    failed?: string[];
}

const view = (o: Opts): PlanView => {
    const held = o.held ?? {};
    const count = countOf(held);
    return {
        quest: () => o.quest ?? 'started',
        questDone: (id: string) => id === 'priestperil' && o.priest === true,
        questStarted: () => (o.quest ?? 'started') !== 'none',
        held: count,
        inv: count,
        runs: (name: string) =>
            o.supplied && name === 'supplies' ? 1 : (o.failed ?? []).filter(f => f === name).length,
        timesDone: (name: string) => (o.supplied && name === 'supplies' ? 1 : 0),
        last: null,
        lastFailed: () => false,
        x: o.x,
        z: o.z,
        floor: 0,
        bank: () => undefined,
        free: 28 - Object.keys(held).length,
        level: () => 57,
        journalSays: () => undefined,
        journalAge: () => undefined,
        hp: { current: 87, max: 87 },
        state: {
            equipment: [],
            inventory: Object.entries(held).map(([name, n], slot) => ({ slot, id: slot, name, count: n })),
            player: { worldX: o.x, worldZ: o.z, level: 0, combat: { inCombat: false } },
            recentDialogs: [],
            gameMessages: (o.messages ?? []).map(text => ({ text, type: 0 })),
            nearbyNpcs: [],
            groundItems: [],
            dialog: { isOpen: false, options: [] },
            interface: { isOpen: false },
            modalOpen: false,
            skills: [{ name: 'Prayer', level: 99, baseLevel: 99, xp: 0 }],
            prayers: {
                activePrayers: Array.from({ length: 30 }, (_, i) => o.missiles === true && i === MISSILES),
                prayerPoints: 99,
                prayerLevel: 99,
            },
        },
    } as unknown as PlanView;
};

const active = (o: Opts) => plan.phases.filter(p => p.when?.(view(o))).map(p => p.name);
const going = { held: { 'Secret way map': 1 } };

describe('death-plateau start', () => {
    test('a long way off it goes to Denulth, the cast left to the route and the runes it keeps', () => {
        const o = { quest: 'none' as const, x: 2945, z: 3369 };
        expect(active(o)).toContain('to-denulth');
        const go = plan.phases.find(p => p.name === 'to-denulth')!;
        expect((go.params as { spells?: boolean }).spells).toBeUndefined();
        expect(plan.spells).toBeUndefined();
        expect(active({ ...o, x: 2896, z: 3528 })).not.toContain('to-denulth');
    });
});

describe('death-plateau secret path', () => {
    test('the near part is walked without the prayer', () => {
        expect(active({ ...going, x: 2830, z: 3600 })).toContain('path-near');
        expect(active({ ...going, x: 2830, z: 3600 })).not.toContain('missiles-on');
    });

    test('near the throwers the prayer goes on, and the far end of the path is walked', () => {
        const o = { ...going, x: 2842, z: 3605 };
        expect(active(o)).toContain('missiles-on');
        expect(active(o)).toContain('path-forth');
        expect(active({ ...o, missiles: true })).not.toContain('missiles-on');
    });

    test('back out of their reach the prayer goes off', () => {
        expect(active({ ...going, x: 2835, z: 3602, missiles: true })).toContain('missiles-off');
        expect(active({ ...going, x: 2855, z: 3607, missiles: true })).not.toContain('missiles-off');
    });

    test('a walk that stops on the edge of the stretch has a next step, and the prayer stays as it is', () => {
        const edge = { ...going, x: 2841, z: 3604 };
        expect(active({ ...edge, missiles: true })).toContain('path-forth');
        expect(active({ ...edge, missiles: true })).not.toContain('missiles-off');
        expect(active({ ...edge, missiles: true })).not.toContain('path-near');
        const back = { x: 2842, z: 3605, messages: ['There are no trolls on the secret path.'] };
        expect(active(back)).toContain('path-back-east');
        expect(active({ ...back, x: 2836, z: 3601 })).not.toContain('path-back-east');
        expect(active({ ...back, x: 2836, z: 3601 })).toContain('path-back');
    });

    test('a run started again on the way back prays before it passes the throwers', () => {
        const o = { x: 2857, z: 3608, messages: ['There are no trolls on the secret path.'] };
        const first = active(o).filter(n => n !== 'journal-read');
        expect(first[0]).toBe('missiles-on');
    });

    test('supplies taken again after a restart only top up what is held', () => {
        const bank = plan.phases.find(p => p.name === 'supplies')!;
        const { withdraw } = bank.params as { withdraw: { upTo?: boolean; fillTo?: unknown }[] };
        expect(withdraw.filter(w => !w.upTo || !w.fillTo)).toEqual([]);
    });

    test('on the way back from the scout it leaves the throwers first, then takes the path home', () => {
        const o = { x: 2857, z: 3608, messages: ['There are no trolls on the secret path.'] };
        expect(active(o)).toContain('path-back-east');
        expect(active({ ...o, x: 2830, z: 3600 })).toContain('path-back');
    });
});

describe('death-plateau supplies the bank lacks', () => {
    const o = { quest: 'none' as const, x: 2945, z: 3369, supplied: true };

    test('no Iron bar: ore is mined, then smelted', () => {
        expect(active({ ...o, held: { Trout: 10 } })).toContain('mine-iron');
        expect(active({ ...o, held: { Trout: 10, 'Iron ore': 3 } })).toContain('smelt-iron');
        expect(active({ ...o, held: { Trout: 10, 'Iron bar': 1 } })).not.toContain('mine-iron');
    });

    test('short of Trout: the gear is bought, the fish lured and cooked', () => {
        const held = { 'Iron bar': 1, Trout: 3 };
        expect(active({ ...o, held })).toContain('fishing-gear');
        const gear = { ...held, 'Fly fishing rod': 1, Feather: 30 };
        expect(active({ ...o, held: gear })).toContain('lure-trout');
        expect(active({ ...o, held: { ...gear, 'Raw trout': 7 } })).toContain('cook-trout');
        expect(active({ ...o, held: { ...gear, 'Raw trout': 7 } })).not.toContain('lure-trout');
        expect(active({ ...o, held: { ...gear, Trout: 10 } })).not.toContain('cook-trout');
    });

    describe('no rod at Gerrant', () => {
        const held = { 'Iron bar': 1, Trout: 3 };
        const asked = { ...o, priest: true, failed: ['fishing-gear'] };
        test("Rufus' raw Trout are fetched in Canifis and cooked", () => {
            expect(active({ ...asked, held })[0]).toBe('to-canifis');
            const there = { ...asked, x: 3508, z: 3494 };
            expect(active({ ...there, held })[0]).toBe('rufus-trout');
            const { params } = plan.phases.find(p => p.name === 'rufus-trout')!;
            const { buy } = (params as (v: PlanView) => { buy: object[] })(
                view({ ...there, held: { ...held, 'Raw trout': 5 } }),
            );
            expect(buy).toEqual([{ item: 'Raw trout', count: 2, minCount: 1 }]);
            expect(active({ ...there, held: { ...held, 'Raw trout': 7 } })[0]).toBe('cook-trout');
        });
        test('a rerun with some of them goes on with him, one with none asks Gerrant again', () => {
            const rerun = { ...o, priest: true };
            expect(active({ ...rerun, held: { ...held, 'Raw trout': 5 } })[0]).toBe('to-canifis');
            expect(active({ ...rerun, held })[0]).toBe('fishing-gear');
        });
        test('with a rod, or the barrier shut, nobody walks there', () => {
            const rod = { ...held, 'Fly fishing rod': 1, Feather: 30 };
            expect(active({ ...asked, held: rod })[0]).toBe('lure-trout');
            expect(active({ ...asked, priest: false, held })).not.toContain('to-canifis');
        });
    });

    test('a supplies visit that failed is made again before anything is made', () => {
        const failed = { ...o, supplied: false, failed: ['supplies'], held: { Trout: 3 } };
        expect(active(failed)[0]).toBe('supplies');
        expect(active(failed)).not.toContain('fishing-gear');
    });

    test('no journal to read: fewer coins show the ale bought, but not after a death, whose bank visit may have failed', () => {
        const unread = ['journal-read', 'journal-read'];
        const poor = { quest: 'started' as const, x: 2906, z: 3539, held: { Coins: 900 }, failed: unread };
        expect(active(poor)).toContain('door-gamble');
        expect(active({ ...poor, failed: [...unread, 'refit'] })).not.toContain('door-gamble');
    });

    test('the leftovers are banked once the Trout and the bar are made', () => {
        const held = { 'Iron bar': 1, Trout: 10, 'Raw salmon': 4, 'Bronze pickaxe': 1 };
        expect(active({ ...o, held })).toContain('clear-made');
        expect(active({ ...o, held: { 'Iron bar': 1, Trout: 10 } })).not.toContain('clear-made');
        expect(active({ ...o, held: { ...held, Trout: 4 } })).not.toContain('clear-made');
    });

    test('nothing is made before the bank was asked, nor once the quest is on', () => {
        expect(active({ ...o, supplied: false, held: {} })).not.toContain('mine-iron');
        expect(active({ ...o, quest: 'started' as const, held: {} })).not.toContain('mine-iron');
    });
});
