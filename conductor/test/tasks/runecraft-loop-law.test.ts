// runecraft-loop at the Law altar, on a small world that answers what the trip sends: banks, the mine, the ship, the temple.
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { LOOP_ALTARS, TO_MONKS, VARROCK_STOP, FALADOR_STOP, AUBURY } from '../../lib/runecraft-loop';
import runecraftLoop from '../../tasks/runecraft-loop';
import { kitMoves, kitReady, MINE_KIT, refusedWorn, SHIP_KIT } from '../../tasks/runecraft-loop/law';
import { logged, simulate, type SimulateOptions } from '../simulate';
import { type World, world } from '../world';

const ESSENCE = 'Rune essence';
const PICK = 'Rune pickaxe';
const ID: Record<string, number> = {
    [ESSENCE]: 1436,
    [PICK]: 1275,
    'Law talisman': 1458,
    'Law rune': 563,
    'Air rune': 556,
    'Water rune': 555,
    'Fire rune': 554,
    'Body talisman': 1446,
    'Mithril scimitar': 1329,
};
type Items = Record<string, number>;
interface Game {
    at: { x: number; z: number; level: number };
    pack: Items;
    worn: string[];
    bank: Items;
    bankOpen: boolean;
    page: number;
    /** A monk who finds something in his search, or one who says nothing; a gangplank that takes nobody ashore. */
    fault?: 'refusal' | 'silent monk' | 'dead gangplank' | 'dead booth' | 'no wield' | 'stuck pickaxe';
}
/** Of one worn item, what the monk refuses. */
const refused = (name: string, slot: number) => {
    const s = world().equipment({ name, id: 1 }).build();
    return refusedWorn({ ...s, equipment: s.equipment.map(i => ({ ...i, name, slot })) }).map(i => i.name);
};
const VARROCK = { x: 3213, z: 3424, level: 0 };
const FALADOR = { x: 2965, z: 3378, level: 0 };
const BY_FALADOR_BOOTH = { x: 3013, z: 3355, level: 0 };
const DOCK = { x: 3044, z: 3236, level: 0 };
const DECK = { x: 2834, z: 3331, level: 1 };
const ENTRANA = { x: 2834, z: 3335, level: 0 };
const MINE = { x: 2907, z: 4836, level: 0 };
const TEMPLE = { x: 2464, z: 4819, level: 0 };
const RICH: Items = { 'Law rune': 40, 'Air rune': 600, 'Water rune': 600, 'Fire rune': 60 };

const build = (g: Game): World => {
    let w = world()
        .skill('Runecraft', 60, 0)
        .skill('Magic', 66, 0)
        .skill('Mining', 60, 0)
        .equipment(...g.worn.map(name => ({ name, id: ID[name] })))
        .player({ at: g.at });
    for (const [name, n] of Object.entries(g.pack))
        if (n > 0) w = w.inv(name, n, { id: ID[name], options: name === PICK ? [{ text: 'Wield', opIndex: 2 }] : [] });
    const near = (t: { x: number; z: number }) => Math.max(Math.abs(t.x - g.at.x), Math.abs(t.z - g.at.z)) <= 15;
    if (near({ x: 3253, z: 3402 })) w = w.npc('Aubury', 3253, 3402, { options: ['Talk-to', 'Trade', 'Teleport'] });
    if (near({ x: 3047, z: 3235 })) w = w.npc('Monk of Entrana', 3047, 3235, { options: ['Talk-to'] });
    if (g.at.level === 1) w = w.loc('Gangplank', 2834, 3333, { id: 2415, options: ['Cross'] });
    if (g.at.x < 2500 && g.at.z > 4800) w = w.loc('Altar', 2464, 4831, { id: 2485, options: ['Craft-rune'] });
    if (g.bankOpen) w = w.bank(Object.entries(g.bank).map(([name, count]) => ({ name, id: ID[name], count })));
    if (g.page > 0 && g.fault === 'refusal')
        w = w.dialog({ text: 'NO WEAPONS OR ARMOUR are permitted', options: ['Click here to continue'] });
    else if (g.page > 0)
        w = w.dialog(
            g.page === 2
                ? { options: ['No, not right now.', "Yes, okay, I'm ready to go."] }
                : { text: `page ${g.page}`, options: ['Click here to continue'] },
        );
    return w;
};
/** The state a tick after `g`, keeping the clock and what the builder does not know of `s`. */
const show = (s: BotWorldState, g: Game): BotWorldState => {
    const next = build(g).build();
    return { ...next, tick: s.tick, player: { ...next.player!, x: 52 << 7, z: 52 << 7 } };
};

const add = (to: Items, name: string, n: number) => {
    to[name] = (to[name] ?? 0) + n;
    if (to[name] <= 0) delete to[name];
};
const nameIn = (s: BotWorldState, slot: number) =>
    Object.keys(ID).find(k => k.toLowerCase() === s.inventory.find(i => i.slot === slot)?.name.toLowerCase());

/** Plays the world from `start`; `sends` and the game afterwards tell what the trip did. */
function play(start: Partial<Game>, opts: Partial<SimulateOptions> = {}) {
    const g: Game = { at: VARROCK, pack: {}, worn: [], bank: { ...RICH }, bankOpen: false, page: 0, ...start };
    g.pack = { ...g.pack };
    g.worn = [...g.worn];
    g.bank = { ...g.bank };
    const slots = () => Object.entries(g.pack).reduce((n, [name, c]) => n + (/rune$/i.test(name) ? 1 : c), 0);
    const spend = (runes: Items) => {
        if (Object.entries(runes).some(([r, n]) => (g.pack[r] ?? 0) < n)) return false;
        for (const [r, n] of Object.entries(runes)) add(g.pack, r, -n);
        return true;
    };
    const act = (a: BotAction, s: BotWorldState) => {
        const why = 'reason' in a ? a.reason : '';
        if (a.type === 'walkTo') {
            g.bankOpen = false;
            g.at = { x: a.x, z: a.z, level: g.at.level };
        } else if (a.type === 'closeModal') g.bankOpen = false;
        else if (why === 'Use-quickly Bank booth' && a.type === 'interactLoc') {
            g.at = { x: a.x, z: a.z + 1, level: 0 };
            g.bankOpen = g.fault !== 'dead booth';
        } else if (a.type === 'bankDeposit' && g.bankOpen) {
            const name = nameIn(s, a.slot);
            const n = name ? (a.amount === -1 ? (g.pack[name] ?? 0) : Math.min(a.amount, g.pack[name] ?? 0)) : 0;
            if (!name) return undefined;
            add(g.pack, name, -n);
            add(g.bank, name, n);
        } else if (a.type === 'bankWithdraw' && g.bankOpen) {
            const row = s.bank.items.find(i => i.slot === a.slot);
            const name = Object.keys(ID).find(k => k.toLowerCase() === row?.name.toLowerCase());
            const n = name ? (a.amount === -1 ? (g.bank[name] ?? 0) : Math.min(a.amount, g.bank[name] ?? 0)) : 0;
            if (!name) return undefined;
            add(g.bank, name, -n);
            add(g.pack, name, n);
        } else if (a.type === 'useEquipmentItem' && slots() < 28 && g.fault !== 'stuck pickaxe') {
            const name = g.worn.shift();
            if (name) add(g.pack, name, 1);
        } else if (why === `Wield ${PICK}` && g.fault !== 'no wield') {
            add(g.pack, PICK, -1);
            g.worn.push(PICK);
        } else if (why === 'Teleport Aubury') g.at = MINE;
        else if (why === 'Mine Rune Essence') add(g.pack, ESSENCE, 28 - slots());
        else if (why === 'cast Falador Teleport' && spend({ 'Law rune': 1, 'Air rune': 3, 'Water rune': 1 }))
            g.at = FALADOR;
        else if (why === 'cast Varrock Teleport' && spend({ 'Law rune': 1, 'Air rune': 3, 'Fire rune': 1 }))
            g.at = VARROCK;
        else if (why === 'Talk-to Monk of Entrana') g.page = g.fault === 'silent monk' ? 0 : 1;
        else if (a.type === 'clickDialogOption') {
            g.page++;
            if (g.page > 4) {
                g.page = 0;
                g.at = DECK;
            }
        } else if (why === 'Cross Gangplank') g.at = g.fault === 'dead gangplank' ? g.at : ENTRANA;
        else if (why === 'use Law talisman on Mysterious ruins') g.at = TEMPLE;
        else if (why === 'Craft-rune Altar') {
            add(g.pack, 'Law rune', g.pack[ESSENCE] ?? 0);
            delete g.pack[ESSENCE];
        } else return undefined;
        return (st: BotWorldState) => show(st, g);
    };
    const first = build(g).build();
    const timeline = [{ ...first, player: { ...first.player!, x: 52 << 7, z: 52 << 7 } }];
    return simulate(runecraftLoop, { params: { altar: 'law' }, timeline, react: act, ...opts }).then(r => ({ r, g }));
}
const until = (ticks: number) => ({ stops: [{ kind: 'ticks' as const, ticks }] });
/** Everything put away: what the trip needs is in the bank. */
const BANKED: Items = { ...RICH, [PICK]: 1, 'Law talisman': 1 };
const TRIP = [
    'bank-talisman',
    'wield',
    'to-mine',
    'mine',
    'leave-mine',
    'bank-pickaxe',
    'sail',
    'ashore',
    'to-altar',
    'craft',
    'leave-temple',
];

describe('runecraft-loop law: the trip', () => {
    test('banks the talisman, mines 25, banks the pickaxe and the Laws, sails, binds and casts back', async () => {
        const { r, g } = await play({ bank: BANKED }, until(60));
        expect(r.steps.slice(0, TRIP.length)).toEqual(TRIP);
        expect(logged(r)).toEqual([]);
        // Whole trips only: every one adds 25 Laws and casts 2.
        const trips = r.sends.filter(x => x === 'Craft-rune Altar').length;
        const casts = r.sends.filter(x => x.endsWith(' Teleport')).length;
        expect(trips).toBeGreaterThan(0);
        expect((g.pack['Law rune'] ?? 0) + (g.bank['Law rune'] ?? 0)).toBe(40 + 25 * trips - casts);
    });

    test('the monk never sees the pickaxe, and the pack is full of essence when it leaves Falador', async () => {
        const { r, g } = await play(
            {
                at: FALADOR,
                worn: [PICK],
                pack: { [ESSENCE]: 25, 'Law rune': 63, 'Air rune': 591 },
                bank: { ...RICH, 'Law talisman': 1 },
            },
            until(4),
        );
        expect(r.steps).toEqual(['bank-pickaxe', 'sail']);
        expect(g.worn).toEqual([]);
        expect(g.pack).toEqual({ [ESSENCE]: 25, 'Air rune': 591, 'Law talisman': 1, 'Fire rune': 1 });
        expect(g.bank).toMatchObject({ [PICK]: 1, 'Law rune': 103 });
    });
});

describe('runecraft-loop law: a restart', () => {
    const aboard = { [ESSENCE]: 25, 'Air rune': 594, 'Law talisman': 1, 'Fire rune': 1 };
    const noPick = { ...RICH, [PICK]: 1 };
    const cases: [string, Partial<Game>, string][] = [
        [
            'in the mine',
            {
                at: MINE,
                worn: [PICK],
                pack: { [ESSENCE]: 9, 'Law rune': 5, 'Air rune': 60, 'Water rune': 1 },
                bank: { ...RICH, 'Law talisman': 1 },
            },
            'mine',
        ],
        [
            'at the Falador bank, the pickaxe off and not banked',
            {
                at: BY_FALADOR_BOOTH,
                pack: { [ESSENCE]: 25, [PICK]: 1, 'Law rune': 5, 'Air rune': 60 },
                bank: { ...RICH, 'Law talisman': 1 },
            },
            'bank-pickaxe',
        ],
        [
            'at the Falador bank, the pickaxe banked and the talisman not out',
            { at: BY_FALADOR_BOOTH, pack: { [ESSENCE]: 25, 'Air rune': 60 }, bank: { ...noPick, 'Law talisman': 1 } },
            'bank-pickaxe',
        ],
        ['on the dock', { at: DOCK, pack: aboard, bank: noPick }, 'sail'],
        ['on the ship', { at: DECK, pack: aboard, bank: noPick }, 'ashore'],
        ['on Entrana', { at: { x: 2859, z: 3350, level: 0 }, pack: aboard, bank: noPick }, 'to-altar'],
        ['at the altar', { at: TEMPLE, pack: aboard, bank: noPick }, 'craft'],
        [
            'in the temple with the Laws',
            { at: TEMPLE, pack: { 'Law rune': 25, 'Air rune': 60, 'Law talisman': 1, 'Fire rune': 1 }, bank: noPick },
            'leave-temple',
        ],
        [
            'at the Varrock bank without the pickaxe',
            {
                at: { x: 3253, z: 3420, level: 0 },
                pack: { 'Law rune': 24, 'Air rune': 60 },
                bank: { ...noPick, 'Law talisman': 1 },
            },
            'bank-talisman',
        ],
    ];
    for (const [where, start, step] of cases)
        test(`${where} goes on with ${step} and ends the trip`, async () => {
            const { r } = await play(start, until(70));
            expect(r.steps[0]).toBe(step);
            expect(r.result.status).toBe('done');
            expect(r.steps).toContain('to-mine');
            expect(r.steps).toContain('leave-temple');
        });
});

test('a monk who walked off is clicked again once the bot stands still away from him', async () => {
    const pack = { [ESSENCE]: 25, 'Air rune': 594, 'Law talisman': 1, 'Fire rune': 1 };
    const { r } = await play({ at: DOCK, pack, bank: { ...RICH, [PICK]: 1 } }, { react: () => undefined, ...until(8) });
    expect(r.sends.filter(x => x === 'Talk-to Monk of Entrana')).toHaveLength(2);
});

describe('runecraft-loop law: ends', () => {
    test('a Varrock bank out of a trip rune ends the loop with the runes spent', async () => {
        const { r } = await play({ bank: { ...BANKED, 'Water rune': 0 } });
        expect(r.result).toMatchObject({ status: 'done', code: 'runes-spent' });
        expect(r.result.reason).toContain('the Varrock East bank lacks 1 more Water rune');
    });

    test('no pickaxe anywhere fails at the first bank; no talisman at Falador is stranded', async () => {
        expect((await play({ bank: { ...RICH } })).r.result.reason).toContain('lacks a pickaxe');
        const { r } = await play({
            at: FALADOR,
            worn: [PICK],
            pack: { [ESSENCE]: 25, 'Air rune': 60 },
            bank: { ...RICH },
        });
        expect(r.result).toMatchObject({ status: 'failed', code: 'stranded' });
    });

    test('the Fire rune and the talisman of the way back are looked for before the mine', async () => {
        const noFire = (await play({ bank: { ...BANKED, 'Fire rune': 0 } })).r;
        expect(noFire.result).toMatchObject({ status: 'done', code: 'runes-spent' });
        expect(noFire.steps).toEqual(['bank-talisman']);
        const noTalisman = (await play({ bank: { ...BANKED, 'Law talisman': 0 } })).r;
        expect(noTalisman.result.reason).toContain('lacks 1 more Law talisman');
    });

    test('worn armour is refused before the trip', async () => {
        const { r } = await play({ worn: [PICK, 'Mithril scimitar'], bank: { ...BANKED } });
        expect(r.result.reason).toBe('preflight: the monk of Entrana refuses Mithril scimitar: take it off');
    });

    test('metal and Mystic boots are refused, Climbing boots and a ring are not', () => {
        expect(refused('Rune boots', 10)).toEqual(['Rune boots']);
        expect(refused('Mystic boots', 10)).toEqual(['Mystic boots']);
        expect(refused('Climbing boots', 10)).toEqual([]);
        expect(refused('Ring of recoil', 12)).toEqual([]);
    });
    test('Runecraft 53 is refused', async () => {
        const w = world().skill('Runecraft', 53, 0).skill('Magic', 66, 0).skill('Mining', 60, 0);
        const r = await simulate(runecraftLoop, { params: { altar: 'law' }, timeline: w.series(2) });
        expect(r.result.reason).toMatch(/law runes need runecraft 54/i);
    });
});

describe('runecraft-loop law: the crossing and the bank go wrong', () => {
    const aboard = { [ESSENCE]: 25, 'Air rune': 594, 'Law talisman': 1, 'Fire rune': 1 };
    const bank = { ...RICH, [PICK]: 1 };

    test('a monk who refuses the gear ends the run at once', async () => {
        const { r } = await play({ at: DOCK, pack: aboard, bank, fault: 'refusal' }, until(200));
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('sail: the monk of Entrana refused the gear');
    });

    test('three tries at a monk who says nothing end the run', async () => {
        const { r } = await play({ at: DOCK, pack: aboard, bank, fault: 'silent monk' }, until(600));
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('the monk of Entrana said nothing');
        expect(r.result.stepRuns).toEqual({ sail: 3 });
    });

    test('three tries at a gangplank that takes nobody ashore end the run', async () => {
        const { r } = await play({ at: DECK, pack: aboard, bank, fault: 'dead gangplank' }, until(600));
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('still on the ship');
        expect(r.result.stepRuns).toEqual({ ashore: 3 });
    });

    test('three bank stops at a booth that never opens end the run', async () => {
        const { r } = await play({ bank: BANKED, fault: 'dead booth' }, until(2000));
        expect(r.result.status).toBe('failed');
        expect(r.result.stepRuns).toEqual({ 'bank-talisman': 3 });
    });

    test('a pickaxe that cannot be wielded stays in the pack and the loop goes on', async () => {
        const { r } = await play({ bank: BANKED, fault: 'no wield' }, until(60));
        expect(r.steps.slice(0, 4)).toEqual(['bank-talisman', 'wield', 'to-mine', 'mine']);
        expect(logged(r).some(x => String(x).includes('it stays in the pack'))).toBe(true);
    });

    test('a pickaxe that will not come off leaves nothing to move, and the bank stop gives up', async () => {
        const pack = { [ESSENCE]: 25, 'Air rune': 3, 'Law talisman': 1, 'Fire rune': 1 };
        const start = { at: BY_FALADOR_BOOTH, worn: [PICK], pack, bank: { ...RICH }, fault: 'stuck pickaxe' as const };
        const { r, g } = await play(start, until(600));
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('the Falador East bank had nothing to move for the trip');
        expect(g.bankOpen).toBe(false);
    });
});

const state = (pack: Items, worn: string[] = [], bank: Items = BANKED) =>
    build({ at: VARROCK, pack, worn, bank, bankOpen: true, page: 0 }).build();
const said = (s: BotWorldState, kit: typeof MINE_KIT) =>
    kitMoves(s, kit).moves.map(m =>
        'deposit' in m ? `in ${m.deposit.name} ${m.amount}` : `out ${m.withdraw.name} ${m.amount}`,
    );

describe('law kits', () => {
    test('the mine kit takes one Water rune, leaves the Law and Air stacks, and banks the rest', () => {
        const s = state({ 'Law rune': 24, 'Air rune': 60, 'Law talisman': 1, 'Mithril scimitar': 1 });
        expect(said(s, MINE_KIT)).toEqual([
            'in Law talisman all',
            'in Mithril scimitar all',
            'out Rune pickaxe 1',
            'out Water rune 1',
        ]);
        expect(said(state({ 'Law rune': 24, 'Air rune': 60, 'Water rune': 500 }, [PICK]), MINE_KIT)).toEqual([
            'in Water rune 499',
        ]);
    });

    test('a second pickaxe of the one kept is banked', () => {
        const s = state({ 'Law rune': 24, 'Air rune': 60, 'Water rune': 1, [PICK]: 2 });
        expect(said(s, MINE_KIT)).toEqual([`in ${PICK} 1`]);
    });

    test('readiness: the exact runes, one pickaxe or none, nothing else', () => {
        const ready = { 'Law rune': 24, 'Air rune': 60, 'Water rune': 1 };
        expect(kitReady(state(ready, [PICK]), MINE_KIT)).toBe(true);
        expect(kitReady(state(ready), MINE_KIT)).toBe(false);
        expect(kitReady(state({ ...ready, [PICK]: 1 }, [PICK]), MINE_KIT)).toBe(false);
        expect(kitReady(state({ ...ready, 'Body talisman': 1 }, [PICK]), MINE_KIT)).toBe(false);
        const ship = { [ESSENCE]: 25, 'Law talisman': 1, 'Fire rune': 1, 'Air rune': 3 };
        expect(kitReady(state(ship), SHIP_KIT)).toBe(true);
        expect(kitReady(state(ship, [PICK]), SHIP_KIT)).toBe(false);
    });
});

test('law geography: no gap wider than the way test allows for the other altars', () => {
    const ways = [
        [VARROCK_STOP.landing, ...VARROCK_STOP.hops, ...AUBURY.hops],
        [FALADOR_STOP.landing, ...FALADOR_STOP.hops, ...TO_MONKS],
        [ENTRANA, ...LOOP_ALTARS.law.hops, LOOP_ALTARS.law.ruins],
    ];
    for (const way of ways)
        for (const [i, t] of way.slice(1).entries())
            expect(Math.max(Math.abs(t.x - way[i]!.x), Math.abs(t.z - way[i]!.z))).toBeLessThanOrEqual(20);
});
