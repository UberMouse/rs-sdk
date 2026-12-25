// The Elemental Workshop plan reads the puzzle (a varp the server never sends) from game messages and probes when a
// resumed run has none; its start needs name the tools.
import { type ItemSpec, pattern } from '../../lib/intents';
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { needLabel } from '../../lib/plan/kit';
import plan from '../../plans/elemental-workshop';
import pickup from '../../tasks/pickup';
import talk from '../../tasks/talk';
import { TANNER_INTERFACE } from '../../actions/dismiss';
import { configId } from '../../lib/packs';
import { dialogScript } from '../dialog-script';
import { simulate } from '../simulate';
import { next as nextPhase, viewOf } from '../view';
import { type World, world } from '../world';

interface Opts {
    messages?: string[];
    inv?: Record<string, number>;
    runs?: Record<string, number>;
    /** Those runs failed. */
    failed?: boolean;
    at?: [number, number];
    /** Names worn, the weapon in slot 3. */
    wielding?: string;
    questState?: string;
    free?: number;
}

/** A view in the workshop holding the ore (so the prep applies), with only what the predicates read. */
const view = (o: Opts = {}): PlanView => {
    const inv = { 'Elemental ore': 1, 'A stone bowl': 1, ...o.inv };
    const [worldX, worldZ] = o.at ?? [2716, 9886];
    const count = (n: ItemSpec) =>
        Object.entries(inv)
            .filter(([k]) => pattern(n).test(k))
            .reduce((a, [, c]) => a + c, 0);
    return {
        state: {
            player: { worldX, worldZ, level: 0, combat: { inCombat: false } },
            inventory: [{ id: 2888, name: 'A stone bowl', count: inv['A stone bowl'] ?? 0 }],
            equipment: o.wielding ? [{ slot: 3, name: o.wielding }] : [],
            gameMessages: (o.messages ?? []).map(text => ({ text })),
            groundItems: [],
            nearbyNpcs: [],
        },
        inv: count,
        held: (n: string) => count(n) + (n === o.wielding ? 1 : 0),
        worn: (n: string) => (n === o.wielding ? 1 : 0),
        level: () => 85,
        runs: (n: string) => o.runs?.[n] ?? 0,
        timesDone: (n: string) => (o.failed ? 0 : (o.runs?.[n] ?? 0)),
        free: o.free ?? 10,
        hp: { current: 90, max: 90 },
        quest: () => o.questState ?? 'started',
        questDone: () => false,
    } as unknown as PlanView;
};

const applies = (name: string, v: PlanView) => {
    const p = plan.phases.find(x => x.name === name);
    if (!p?.when) throw new Error(`no phase ${name}`);
    return p.when(v);
};
const firing = (v: PlanView) => plan.phases.filter(p => p.when?.(v)).map(p => p.name);

describe('elemental-workshop: puzzle state from the messages', () => {
    test('a fresh run starts with the right valve', () => {
        expect(firing(view())).toContain('valve-right');
    });

    test('a locked-off valve means the water already runs: the bellows are asked next', () => {
        const v = view({ messages: ['Now that the water wheel is running, the valve seems locked off.'] });
        expect(applies('valve-right', v)).toBe(false);
        expect(applies('bellows', v)).toBe(true);
    });

    test('a full pack eats for the leather and the bowl, out of its last fish too', () => {
        for (const [fish, free, next] of [
            [7, 1, 'make-room'],
            [6, 1, 'bowl'],
            [6, 0, 'make-room'],
            [1, 0, 'make-room'],
        ] as const) {
            const inv = { 'A stone bowl': 0, Leather: 1, Swordfish: fish };
            expect(firing(view({ inv, free }))[0]).toBe(next);
        }
    });

    test('mended bellows go to the air lever, whether this run mended them or found them so', () => {
        for (const m of [
            'You stitch the leather over the hole in the bellows.',
            'The bellows already look fixed to you.',
        ]) {
            const v = view({ messages: ['You hear the sound of a water wheel starting up.', m], runs: { bellows: 1 } });
            expect(applies('bellows', v)).toBe(false);
            expect(applies('air-lever', v)).toBe(true);
        }
    });

    test('bellows reported unmended without leather are not asked again', () => {
        const v = view({
            messages: [
                'You hear the sound of a water wheel starting up.',
                'You need a piece of leather, some thread and a needle to fix this.',
            ],
            runs: { bellows: 1 },
        });
        expect(applies('bellows', v)).toBe(false);
        expect(applies('air-lever', v)).toBe(false);
        expect(applies('leather', v)).toBe(true);
    });
    test('a try at the bellows that failed says nothing about them: they are asked again', () => {
        const messages = ['You hear the sound of a water wheel starting up.'];
        for (const failed of [true, false]) {
            const v = view({ messages, runs: { bellows: 1 }, failed });
            expect([failed, applies('bellows', v), applies('air-lever', v)]).toEqual([failed, failed, !failed]);
        }
    });

    test('with air, water and a lit furnace the ore goes in', () => {
        const v = view({
            messages: [
                'You hear the sound of a water wheel starting up.',
                'The bellows pump air down the pipe.',
                'The furnace bursts in to life.',
            ],
        });
        expect(applies('smelt', v)).toBe(true);
    });
});

describe('elemental-workshop: start needs', () => {
    test('name the hammer, needle, thread, four coal and a blade for the key', () => {
        const labels = (plan.needs ?? []).map(n => n.label ?? String(n.item));
        expect(labels).toEqual(['Hammer', 'Needle', 'Thread', 'Coal', 'a knife or a slashing weapon']);
        expect(plan.needs?.[3]?.count).toBe(4);
    });

    test('are skipped once the key is cut or the workshop entered', () => {
        expect(plan.needsUnless?.(view({ at: [2710, 3490] }))).toBe(false);
        expect(plan.needsUnless?.(view())).toBe(true);
        expect(plan.needsUnless?.(view({ at: [2710, 3490], inv: { 'Battered key': 1 } }))).toBe(true);
    });
});

describe('elemental-workshop: defend', () => {
    test('fights with Strength even when Attack is 99', () => {
        const { params } = plan.phases.find(p => p.name === 'defend')!;
        expect(typeof params === 'function' ? params(view()) : params).toMatchObject({
            skill: 'Strength',
            allowMaxed: true,
        });
    });
});

describe('elemental-workshop: the key is cut with the wielded scimitar', () => {
    const outside = { at: [2714, 3481] as [number, number], inv: { 'Elemental ore': 0, 'Battered book': 1 } };

    test('a wielded scimitar and no blade in the pack: it comes off, nothing is cut yet', () => {
        const v = view({ ...outside, wielding: 'Mithril scimitar' });
        expect(applies('unwield', v)).toBe(true);
        expect(applies('cut', v)).toBe(false);
    });

    test('the scimitar in the pack cuts the key, and is not taken off again', () => {
        const v = view({ ...outside, inv: { ...outside.inv, 'Mithril scimitar': 1 } });
        expect(applies('cut', v)).toBe(true);
        expect(applies('unwield', v)).toBe(false);
        expect(applies('rewield', v)).toBe(false);
    });

    test('a full pack eats a fish before the weapon comes off, while it holds one', () => {
        const full = { ...outside, wielding: 'Mithril scimitar', free: 1 };
        expect(applies('cut-room', view({ ...full, inv: { ...outside.inv, Swordfish: 1 } }))).toBe(true);
        expect(applies('cut-room', view(full))).toBe(false);
        expect(applies('cut-room', view({ ...full, free: 2, inv: { ...outside.inv, Swordfish: 1 } }))).toBe(false);
    });

    test('a knife in the pack needs no unwielding', () => {
        const v = view({ ...outside, inv: { ...outside.inv, Knife: 1 }, wielding: 'Mithril scimitar' });
        expect(applies('cut', v)).toBe(true);
        expect(applies('unwield', v)).toBe(false);
    });

    test('with the key cut the scimitar goes back on, ahead of every fight', () => {
        const v = view({ ...outside, inv: { 'Battered key': 1, 'Mithril scimitar': 1 } });
        expect(firing(v)[0]).toBe('rewield');
        expect(applies('cut', v)).toBe(false);
    });

    test('in the workshop a scimitar in the pack is worn; a wielded one is left alone', () => {
        expect(applies('rewield', view({ inv: { 'Mithril scimitar': 1 } }))).toBe(true);
        expect(applies('rewield', view({ inv: { 'Mithril scimitar': 1 }, wielding: 'Bronze sword' }))).toBe(false);
    });
});

describe('elemental-workshop: kit', () => {
    test('fetches a pickaxe and sharks from the bank', () => {
        expect((plan.kit ?? []).map(needLabel)).toEqual(['pickaxe', 'food (heals 7 or more, sure 9 or more)']);
    });
});

const attacked = (w: World) => w.npcBeside('Earth elemental', { attacking: true, inCombat: true });

describe('elemental-workshop: the ore is taken with the next elemental on the bot', () => {
    const AT = { x: 2703, z: 9905 };
    const bare = world().player({ at: AT }).inv('Swordfish', 8, { id: 373 });
    const takeOre = plan.phases.find(p => p.name === 'take-ore')!;

    test('the pickup takes it while the elemental fights', async () => {
        const lying = attacked(bare).ground('Elemental ore', AT.x, AT.z + 2, 1, { id: 2892 });
        const r = await simulate(pickup, {
            params: takeOre.params as Record<string, unknown>,
            timeline: lying.series(20, (w, i) =>
                i >= 4 ? attacked(bare.tick(i)).inv('Elemental ore', 1, { id: 2892 }) : w.player({ inCombat: i >= 1 }),
            ),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual(['take Elemental ore']);
    });
});

const picks = (at: { x: number; z: number }, held: string[], ran: string[], said: string[] = []) => {
    const kit = ['Battered key', 'Elemental ore', 'Hammer', 'Needle', 'Thread', 'Coal', ...held];
    const pack = kit.reduce((w, name, i) => w.inv(name, 1, { id: 10 + i }), world().levels({}, 85));
    const w = said.reduce(
        (sum, text) => sum.message(text),
        pack
            .quests({ elemental_workshop: 'started' })
            .equipment({ name: 'Mithril scimitar', id: 1329 })
            .inv('A stone bowl', 1, { id: 2888 })
            .player({ at }),
    );
    return nextPhase(plan, viewOf(plan, w, { ran, bank: {} }));
};

// quest_elemental_workshop.rs2: the Boxes give the leather once an account, the bellows take any. A death takes it.
describe('elemental-workshop: the leather lost before the bellows had it', () => {
    const DOWN = { x: 2716, z: 9888 };
    const FIELD = { x: 3257, z: 3280 };
    const RUNNING = 'Now that the water wheel is running, the valve seems locked off.';
    const WANTED = 'You need a piece of leather, some thread and a needle to fix this.';
    const LOST = ["It's empty.", RUNNING, WANTED];
    test('the bellows ask for it: the bank, a cow, the tanner, and down again', () => {
        const probed = ['leather', 'bellows'];
        const banked = [...probed, 'leather-bank'];
        // begun again, the bellows are asked first, then the Boxes
        expect(picks(DOWN, [], [], [RUNNING])).toBe('bellows');
        expect(picks(DOWN, [], ['bellows'], [RUNNING, WANTED])).toBe('leather');
        expect(picks(DOWN, [], probed, LOST)).toBe('leather-bank');
        // on the way the messages are pushed out
        expect(picks(FIELD, [], banked)).toBe('cow');
        expect(picks(FIELD, ['Cowhide'], banked)).toBe('tan');
        expect(picks(FIELD, ['Leather'], banked)).toBe('stairs');
        expect(picks(DOWN, ['Leather'], banked, [RUNNING])).toBe('bellows');
        const mended = [RUNNING, 'You stitch the leather over the hole in the bellows.'];
        expect(picks(DOWN, [], banked, mended)).toBe('air-lever');
        // begun again with the hide in the pack
        expect(picks(FIELD, ['Cowhide', 'Coins'], ['leather-bank'])).toBe('tan');
    });

    test('nobody goes for it who has it, or has not asked the Boxes and the bellows', () => {
        expect(picks(FIELD, [], [])).toBe('stairs');
        expect(picks(DOWN, ['Leather'], ['leather'], [RUNNING])).toBe('bellows');
        expect(picks(DOWN, [], ['leather', 'bellows'], [RUNNING, 'The bellows already look fixed to you.'])).toBe(
            'air-lever',
        );
    });
});

// tanner.rs2: the choice opens his window, and the click on "Soft leather" closes it and makes the leather.
describe('elemental-workshop: the hide at the tanner', () => {
    const SOFT = configId('interface', 'tanner:com_96')!;
    const tan = plan.phases.find(p => p.name === 'tan')!;
    const start = world()
        .player({ at: { x: 3276, z: 3193 } })
        .npcBeside('Tanner', { options: ['Talk-to', 'Trade'] })
        .inv('Cowhide', 1, { id: 1739 })
        .inv('Coins', 50, { id: 995 });

    test('his window stays open for the click, the guards of the run at work, and nothing is left open', async () => {
        const said = dialogScript([[], [], ['Yes please.', 'No thanks.'], null]);
        let window: 'shut' | 'open' | 'done' = 'shut';
        const r = await simulate(talk, {
            params: tan.params,
            timeline: start.series(60),
            react: (action, state) => {
                if (action.type === 'clickDialogOption' && said.shown === 3) {
                    window = 'open';
                    const shut = said.react(action, state)!;
                    return s => {
                        if (window !== 'open') return shut(s);
                        const open = world(shut(s)).modal(TANNER_INTERFACE).build();
                        const debugInfo = [`#${SOFT} type=4 btn=1 text="Soft leather: 1 gp"`];
                        return { ...open, interface: { ...open.interface, debugInfo } };
                    };
                }
                if (action.type === 'closeModal' && window === 'open') window = 'shut';
                if (action.type === 'clickComponent' && action.componentId === SOFT && window === 'open') {
                    window = 'done';
                    return s =>
                        world(s).modal(false).inv('Cowhide', 0, { id: 1739 }).inv('Leather', 1, { id: 1741 }).build();
                }
                return said.react(action, state);
            },
        });
        expect(r.result).toMatchObject({ status: 'done' });
        const last = r.driver.state();
        expect(last.inventory.map(i => i.name)).toContain('Leather');
        expect(last.interface.isOpen).toBe(false);
    });
});
