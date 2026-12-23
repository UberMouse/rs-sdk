// lost-city on the route's start: the kit comes from the bank, and the boat leg banks the axe and every worn item (the Entrana
// monk refuses them) before it boards; lost-city-law-rune ends only with a Law rune and the air and earth runes.
import { fishHealing } from '../../lib/food';
import { describe, expect, test } from 'bun:test';
import { type ItemSpec, pattern } from '../../lib/intents';
import type { PlanView } from '../../lib/plan';
import lostCity, { mainland } from '../../plans/lost-city';
import lawRune from '../../plans/lost-city-law-rune';
import talk from '../../tasks/talk';
import { dialogScript } from '../dialog-script';
import { simulate } from '../simulate';
import { world } from '../world';

interface Held {
    inv?: string[];
    worn?: string[];
    x?: number;
    z?: number;
    said?: string[];
}
/** A view on the mainland (Port Sarim side) after Shamus has spoken, holding `inv` and wearing `worn`. */
const view = ({
    inv = [],
    worn = [],
    x = 3100,
    z = 3240,
    said = ['The leprechaun magically disappears.'],
}: Held): PlanView =>
    ({
        state: {
            player: { worldX: x, worldZ: z, level: 0, combat: { inCombat: false } },
            inventory: inv.map(name => ({ name })),
            equipment: worn.map(name => ({ name })),
            recentDialogs: [{ text: said }],
            gameMessages: [],
            nearbyNpcs: [],
            nearbyPlayers: [],
        },
        inv: (item: ItemSpec) => inv.filter(h => pattern(item).test(h)).length,
        runs: () => 0,
        timesDone: () => 0,
        quest: () => 'started',
        x,
        z,
        floor: 0,
        questDone: () => false,
        journalAge: () => 1,
        journalSays: () => undefined,
    }) as unknown as PlanView;

const phase = (plan: typeof lostCity, name: string) => plan.phases.find(p => p.name === name)!;
const KIT = ['Knife', 'Shark', 'Shark'];

/** After `runs` stock runs, `done` of them done, with `food` sharks in the pack. */
const stockedWith = (food: number, runs = 1, done = runs) =>
    ({
        ...view({ inv: ['Knife', ...Array<string>(food).fill('Shark')] }),
        runs: () => runs,
        timesDone: () => done,
    }) as PlanView;

describe('lost-city boat leg', () => {
    test('with the axe in the pack the gear is banked first, not dropped', () => {
        const v = view({ inv: [...KIT, 'Bronze axe'], worn: ['Rune scimitar'] });
        expect(phase(lostCity, 'stash').when!(v)).toBe(true);
        expect(phase(lostCity, 'strip').when!(v)).toBe(false);
        expect(phase(lostCity, 'board').when!(v)).toBe(false);
        expect(lostCity.phases.some(p => p.name === 'drop-axe')).toBe(false);
    });

    test('with a clean pack the worn gear is taken off, then banked, then the boat', () => {
        const v = view({ inv: KIT, worn: ['Rune scimitar', 'Rune platebody'] });
        expect(phase(lostCity, 'strip').when!(v)).toBe(true);
        expect(phase(lostCity, 'board').when!(v)).toBe(false);
        const stripped = view({ inv: [...KIT, 'Rune scimitar', 'Rune platebody'] });
        expect(phase(lostCity, 'stash').when!(stripped)).toBe(true);
        expect(phase(lostCity, 'strip').when!(stripped)).toBe(false);
    });

    test('bare with the kit it first fills the pack with food, then boards', () => {
        const light = view({ inv: KIT });
        expect(phase(lostCity, 'stock').when!(light)).toBe(true);
        expect(phase(lostCity, 'board').when!(light)).toBe(false);
        const full = view({ inv: [...KIT, ...Array(20).fill('Shark')] });
        expect(phase(lostCity, 'stock').when!(full)).toBe(false);
        expect(phase(lostCity, 'board').when!(full)).toBe(true);
        expect(phase(lostCity, 'stash').when!(full)).toBe(false);
    });

    test('short of the food wanted after a stock run, it boards from 15 and never below', () => {
        expect(phase(lostCity, 'board').when!(stockedWith(15))).toBe(true);
        expect(phase(lostCity, 'stock').when!(stockedWith(15))).toBe(false);
        expect(phase(lostCity, 'stock').when!(stockedWith(15, 0))).toBe(true);
        for (const runs of [1, 2]) expect(phase(lostCity, 'board').when!(stockedWith(14, runs))).toBe(false);
    });

    test('a stock run that failed is no stocking: it does not sail on 15 fish, it banks again', () => {
        expect(phase(lostCity, 'board').when!(stockedWith(15, 1, 0))).toBe(false);
        expect(phase(lostCity, 'stock').when!(stockedWith(15, 1, 0))).toBe(true);
    });

    test('before Shamus has spoken none of the three applies', () => {
        const v = view({ inv: [...KIT, 'Bronze axe'], worn: ['Rune scimitar'], said: [] });
        for (const n of ['stash', 'strip', 'board']) expect(phase(lostCity, n).when!(v)).toBe(false);
    });

    test('the stash bank keeps the kit, nothing else', () => {
        expect(phase(lostCity, 'stash').params).toMatchObject({
            depositAllExcept: ['Knife', ...fishHealing(14)],
        });
    });

    test('the kit is the knife alone (a resume past the door has no bank); the axe is fetched by a phase', () => {
        expect(lostCity.kit!.map(k => k.label)).toEqual(['Knife']);
        const fetch = phase(lostCity, 'fetch-axe');
        expect(fetch.when!(view({ inv: KIT, said: [] }))).toBe(true);
        expect(fetch.when!(view({ inv: [...KIT, 'Rune axe'], said: [] }))).toBe(false);
        expect(fetch.when!(view({ inv: KIT }))).toBe(false);
    });
});

// shamus.rs2: at stage 1 he explains; from stage 2 on he only repeats it, under another option.
describe('lost-city Shamus', () => {
    test.each([
        ['How does it fit in a shed then?', "I've been in that shed, I didn't see a city."],
        ["I'm not sure.", 'How do I get to Zanaris again?'],
    ])('the talk answers the menu "%s" | "%s"', async (...menu) => {
        const r = await simulate(talk, {
            params: phase(lostCity, 'shamus').params as { npc: string; choices: string[] },
            timeline: world()
                .npcBeside('Shamus', { options: ['Talk-to'] })
                .series(40),
            react: dialogScript([[], menu, [], null]).react,
        });
        expect(r.result.reason).toBe('talk: talked to ^Shamus$, 1 choice made');
        expect(r.result.status).toBe('done');
    });

    test.each([
        "Otherwise Yer'll just be ending up in the shed.",
        'Dramenwood staffs are crafted from branches of the Dramen tree, so they are.',
        'The monks are running a ship from Port Sarim to Entrana, I hear too.',
    ])('a talk cut short at "%s" is not told: he is asked again', line => {
        const v = view({ inv: [...KIT, 'Bronze axe'], said: [line] });
        expect(phase(lostCity, 'stash').when!(v)).toBe(false);
        expect(phase(lostCity, 'chop-leprechaun').when!(v)).toBe(true);
    });

    test('what he repeats shows the way was told: the boat leg follows, not another chop', () => {
        const v = view({ inv: [...KIT, 'Bronze axe'], said: ['The leprechaun magically disappears.'] });
        expect(phase(lostCity, 'stash').when!(v)).toBe(true);
        expect(phase(lostCity, 'chop-leprechaun').when!(v)).toBe(false);
    });
});

const atTree = (npcs: { name: string; targetIndex: number; distance: number }[]) => {
    const v = view({ x: 2860, z: 9738 }) as unknown as { state: Record<string, any> };
    // Demons and zombies can all be attacked (lib/interrupts.ts `attackers`).
    v.state.nearbyNpcs = npcs.map(n => ({ ...n, options: ['Attack'] }));
    return v as unknown as PlanView;
};
const PLAYER_TARGET = 32768;

describe('lost-city at the Dramen tree', () => {
    test('a Greater demon on the bot is run from; one that merely stands in view is not', () => {
        const dodge = phase(lostCity, 'dodge-demon');
        expect(dodge.when!(atTree([{ name: 'Greater demon', targetIndex: PLAYER_TARGET + 1, distance: 1 }]))).toBe(
            true,
        );
        expect(dodge.when!(atTree([{ name: 'Greater demon', targetIndex: -1, distance: 10 }]))).toBe(false);
        expect(dodge.when!(atTree([{ name: 'Zombie', targetIndex: PLAYER_TARGET + 1, distance: 1 }]))).toBe(false);
    });
});

const PHASES = lostCity.phases.map(p => p.name);
/** The first phase whose `when` holds, as the runner picks it. */
const pick = (v: PlanView) => lostCity.phases.find(p => p.when!(v))?.name;
const carved = (o: Held & { hp?: number }) => {
    const v = view({ x: 2860, z: 9738, ...o }) as unknown as { state: Record<string, any> } & Record<string, unknown>;
    v.hp = { current: o.hp ?? 90, max: 93 };
    return v as unknown as PlanView;
};

describe('lost-city out by the Magic door', () => {
    const STAVES = ['Dramen staff', 'Dramen staff', 'Dramen staff'];
    const PACK = ['Knife', ...STAVES, 'Bronze axe', 'Shark', 'Shark', 'Shark'];

    test('two spare staffs are cut at the tree first, and only there', () => {
        const at = (staves: number, o: Held = {}) =>
            pick(carved({ inv: ['Knife', 'Bronze axe', 'Shark', ...STAVES.slice(0, staves)], ...o }));
        expect(at(0)).toBe('chop-dramen');
        expect(pick(carved({ inv: ['Knife', 'Bronze axe', 'Dramen branch', 'Dramen staff'] }))).toBe('carve');
        expect(at(1)).toBe('chop-dramen');
        expect(at(2)).toBe('chop-dramen');
        expect(at(3)).toBe('door-trim');
        expect(at(1, { x: 2873, z: 9750 })).toBe('door-trim');
    });

    test('everything past the knife, the staff and one food is dropped before the door', () => {
        const v = carved({ inv: PACK });
        expect(pick(v)).toBe('door-trim');
        const trim = phase(lostCity, 'door-trim').params as (v: PlanView) => { drop: unknown };
        expect(trim(v).drop).toEqual([
            { item: '^Bronze axe$', count: 1 },
            { item: '^Shark$', count: 2 },
        ]);
    });

    test('hurt, the spare food is eaten first', () => {
        expect(pick(carved({ inv: PACK, hp: 40 }))).toBe('door-eat');
        expect(pick(carved({ inv: ['Knife', 'Dramen staff', 'Shark'], hp: 40 }))).toBe('magic-door');
    });

    test('with three items the door is opened; no teleport is in the plan', () => {
        expect(pick(carved({ inv: ['Knife', 'Dramen staff', 'Swordfish'] }))).toBe('magic-door');
        expect(PHASES).not.toContain('tele-out');
    });

    test('a demon on the bot is run from toward the door', () => {
        const v = carved({ inv: PACK }) as unknown as { state: Record<string, any> };
        v.state.nearbyNpcs = [{ name: 'Greater demon', targetIndex: 32769, distance: 1, options: ['Attack'] }];
        expect(pick(v as unknown as PlanView)).toBe('door-run');
    });

    test('in the Wilderness only the run south applies, opted in, with the staff worn or not', () => {
        for (const z of [3772, 3600, 3520]) {
            const v = carved({ x: 3250, z, inv: ['Knife', 'Dramen staff', 'Shark'] });
            expect(pick(v)).toBe('wild-out');
            const worn = carved({ x: 3250, z, inv: ['Knife', 'Shark'], worn: ['Dramen staff'] });
            expect(pick(worn)).toBe('wild-out');
        }
        expect(phase(lostCity, 'wild-out').params).toMatchObject({
            flee: true,
            wilderness: true,
            to: { x: 3202, z: 3171 },
        });
        // the door is the only way out of the dungeon: no food may be left
        expect(phase(lostCity, 'magic-door').params).toMatchObject({ wilderness: true, escape: true });
        // the walk up to it can open it, and then the run fails for the way back in: the plan goes on outside
        expect(phase(lostCity, 'magic-door').onFail).toBe('continue');
        expect(pick(carved({ x: 3250, z: 3519, inv: ['Knife', 'Dramen staff', 'Shark'] }))).toBe('wear-staff');
    });
});

const rune = (inv: string[]) => view({ inv });

describe('lost-city-law-rune', () => {
    test('it is done only with a law rune and the air and earth runes out of the dungeon', () => {
        const all = ['Law rune', 'Air rune', 'Air rune', 'Air rune', 'Earth rune', 'Knife', ...Array(14).fill('Shark')];
        expect(lawRune.until!(rune(all))).toBe(true);
        expect(lawRune.until!(rune(['Law rune']))).toBe(false);
        expect(lawRune.until!(rune(all.slice(1)))).toBe(false);
        expect(lawRune.until!(rune(all.filter(i => i !== 'Knife')))).toBe(false);
        expect(lawRune.until!(rune(all.slice(0, -1)))).toBe(false);
    });

    test('with the law rune and no air runes it buys them, with none it keeps hunting', () => {
        expect(phase(lawRune as never, 'runes').when!(rune(['Law rune']))).toBe(true);
        expect(phase(lawRune as never, 'runes').when!(rune([]))).toBe(false);
    });
});

const onMainland = (x: number, z: number, floor = 0) => mainland({ ...view({ x, z }), floor } as PlanView);

test('Zanaris, Morytania and a dungeon next to the dramen tree count as the mainland; the deck and the tree do not', () => {
    expect([onMainland(3154, 9577), onMainland(3496, 3211), onMainland(2900, 9800), onMainland(2595, 3088, 1)]).toEqual(
        Array(4).fill(true),
    );
    expect([onMainland(2834, 3331, 1), onMainland(2859, 9735), onMainland(3250, 3772)]).toEqual([false, false, false]);
});
