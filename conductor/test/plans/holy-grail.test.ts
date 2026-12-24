// Holy Grail picks its step by the stage its journal shows (lib/quest-stage.ts), not by the items held.
import { type ItemSpec, pattern } from '../../lib/intents';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { QuestFacts } from '../../../wiki/world/quest-facts/types';
import { definePlan, type Phase, phase, type PlanView } from '../../lib/plan';
import { stageIn, stageIs, stageStale, stagesSeen } from '../../lib/quest-stage';
import holyGrail, { maidenNear, MOVERS, walkToMaiden } from '../../plans/holy-grail';
import waitTask from '../../tasks/wait';
import { walking } from '../react';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const FACTS = JSON.parse(
    readFileSync(join(import.meta.dir, '../../../wiki/quest-facts/grail.json'), 'utf8'),
) as QuestFacts;
/** The journal's text at a stage, with none of the lines that depend on something. */
const textAt = (stage: string): string =>
    FACTS.journal!.pages.find(p => p.stages.includes(FACTS.stages[stage]!))!.lines.join(' ');

interface World {
    tab?: 'none' | 'started' | 'done';
    text?: string;
    age?: number;
    last?: string;
    pack?: Record<string, number>;
    worn?: string[];
    at?: readonly [x: number, z: number, level?: number];
    dialog?: boolean;
    modal?: boolean;
    inCombat?: boolean;
    npcs?: { name: string; x: number; z: number }[];
    ran?: string[];
    prayer?: number;
    hp?: number;
    /** The bank as last seen. */
    bank?: Record<string, number>;
    /** Those of `ran` that failed. */
    failed?: string[];
}
const view = (w: World): PlanView => {
    const { tab = 'started', text, age = 0, last, pack = {}, worn = [], at = [2757, 3500] } = w;
    const { dialog = false, modal = false, inCombat = false, npcs = [], prayer = 43, ran = [], hp = 48 } = w;
    const count = (n: ItemSpec) =>
        Object.entries(pack)
            .filter(([k]) => pattern(n).test(k))
            .reduce((a, [, c]) => a + c, 0);
    return {
        inv: count,
        bank: (n: string) => (w.bank ? (w.bank[n] ?? 0) : undefined),
        coins: pack.Coins ?? 0,
        held: (n: ItemSpec) => count(n) > 0,
        quest: () => tab,
        questStarted: () => tab === 'started',
        questDone: () => tab === 'done',
        journalText: () => text,
        journalAge: () => (text === undefined ? undefined : age),
        last: last ? { phase: last, status: 'done' } : undefined,
        runs: (p: string) => (ran.includes(p) ? 1 : 0),
        timesDone: (p: string) => (ran.includes(p) && !w.failed?.includes(p) ? 1 : 0),
        x: at[0],
        z: at[1],
        floor: at[2] ?? 0,
        hp: { current: hp, max: 48 },
        free: 28 - Object.keys(pack).length,
        state: {
            tick: 1,
            player: {
                worldX: at[0],
                worldZ: at[1],
                level: at[2] ?? 0,
                combat: { inCombat, lastDamageTick: inCombat ? 1 : -1 },
            },
            inventory: Object.entries(pack).map(([name, c], slot) => ({ slot, id: slot, name, count: c })),
            equipment: worn.map((name, slot) => ({ slot, id: slot, name, count: 1 })),
            skills: [{ name: 'Prayer', level: prayer, baseLevel: 43, experience: 0 }],
            prayers: { activePrayers: [], prayerPoints: prayer, prayerLevel: 43 },
            dialog: { isOpen: dialog, options: [] },
            recentDialogs: [],
            gameMessages: [],
            nearbyLocs: [],
            nearbyNpcs: npcs,
            modalOpen: modal,
            interface: { isOpen: modal, interfaceId: modal ? 1 : -1 },
        },
    } as unknown as PlanView;
};
const next = (w: World) => holyGrail.phases.find(p => p.when?.(view(w)))?.name;
const ARMED = { pack: { Coins: 290 }, worn: ['Excalibur', 'Mithril platebody', 'Mithril platelegs'] };

const phaseOf = (name: string) => holyGrail.phases.find(p => p.name === name)!;
const at = (w: World) => (c: (v: PlanView) => boolean) => c(view(w));

describe('stageIs', () => {
    test('reads the journal, and is false while it is unread', () => {
        const merlin = stageIs('grail', 'grail_started');
        expect(at({ text: textAt('grail_started') })(merlin)).toBe(true);
        expect(at({ text: textAt('grail_spoken_merlin') })(merlin)).toBe(false);
        expect(at({})(merlin)).toBe(false);
        expect(at({ text: 'Something the scripts never print.' })(merlin)).toBe(false);
    });
    test('needs no journal before the quest or after it', () => {
        expect(at({ tab: 'none' })(stageIs('grail', 'grail_not_started'))).toBe(true);
        expect(stagesSeen(view({ tab: 'done' }), 'grail')).toEqual([10]);
    });
    test('stageIn takes both ends', () => {
        const trip = stageIn('grail', 'grail_spoken_crone', 'grail_failed_defeat_titan');
        const holds = [
            'grail_spoken_merlin',
            'grail_spoken_crone',
            'grail_failed_defeat_titan',
            'grail_finding_percival',
        ];
        expect(holds.map(s => at({ text: textAt(s) })(trip))).toEqual([false, true, true, false]);
        expect(() => stageIn('grail', 'grail_complete', 'grail_started')).toThrow('not before');
    });
});

describe('holy-grail', () => {
    test('reads the journal first, and again after a step that can move the quest', () => {
        expect(next({})).toBe('journal-read');
        expect(next({ text: textAt('grail_started'), age: 1, last: 'merlin' })).toBe('journal-read');
        expect(next({ text: textAt('grail_started'), age: 1, last: 'leave-workshop' })).toBe('merlin');
    });
    test('Excalibur already held after the start goes to Merlin (conductor5 2026-12-21T17-20-12 stopped there)', () => {
        expect(next({ text: textAt('grail_started'), ...ARMED })).toBe('merlin');
    });
    test('arms go to the bank before the Entrana boat', () => {
        const text = textAt('grail_spoken_merlin');
        expect(next({ text, ...ARMED })).toBe('strip');
        expect(next({ text, pack: { Coins: 290, Excalibur: 1 } })).toBe('bank-arms');
        expect(next({ text, pack: { Coins: 290 } })).toBe('entrana-out');
    });
    test('a pack with no room for the worn gear goes to the bank before the strip', () => {
        const full = Object.fromEntries(Array.from({ length: 28 }, (_, i) => [`Thing ${i}`, 1]));
        expect(next({ text: textAt('grail_spoken_merlin'), worn: ARMED.worn, pack: full })).toBe('bank-arms');
    });
    test('after the Crone: Galahad, the gear, the whistles, the ship, whatever the coins say', () => {
        const text = textAt('grail_spoken_crone');
        const napkin = { 'Holy table napkin': 1 };
        expect(next({ text, pack: { Coins: 230 } })).toBe('galahad');
        expect(next({ text, pack: { Coins: 230, ...napkin } })).toBe('gear');
        const geared = { text, worn: ARMED.worn };
        const fed = { Coins: 230, Swordfish: 10, ...napkin };
        expect(next({ ...geared, pack: fed })).toBe('whistle-door');
        expect(next({ ...geared, pack: { ...fed, 'Magic whistle': 2 } })).toBe('ship-karamja');
    });
    test('after a death in the realm: the fares, Galahad, and the Lady for the sword the bank has not got', () => {
        const text = textAt('grail_spoken_crone');
        const armour = { 'Mithril platebody': 1, 'Mithril platelegs': 1 };
        expect(next({ text, pack: armour })).toBe('fares');
        expect(next({ text, pack: { ...armour, Coins: 800 } })).toBe('galahad');
        const napkin = { ...armour, 'Holy table napkin': 1 };
        expect(next({ text, pack: { ...napkin, Coins: 800 } })).toBe('gear');
        expect(next({ text, pack: { ...napkin, Coins: 800 }, ran: ['gear'] })).toBe('lady');
        expect(next({ text, pack: { ...napkin, Coins: 800 }, ran: ['gear'], failed: ['gear'] })).toBe('gear');
        expect(next({ text, pack: { ...napkin, Coins: 230 }, ran: ['gear'] })).toBe('fares');
        expect(next({ text, pack: { ...napkin, Coins: 300, Excalibur: 1 }, ran: ['gear'] })).toBe('wear');
    });
    test('after a death past the Fisher King: the cloth from Galahad, whistles and the ship, all without the sword', () => {
        for (const stage of ['grail_finding_percival', 'grail_given_whistle']) {
            const text = textAt(stage);
            expect(next({ text, pack: { Coins: 1 } })).toBe('fares');
            expect(next({ text, pack: { Coins: 230 } })).toBe('galahad-again');
            const cloth = { Coins: 230, 'Holy table napkin': 1 };
            expect(next({ text, pack: cloth })).toBe('whistle-door');
        }
        const sent = {
            text: textAt('grail_given_whistle'),
            pack: { Coins: 230, 'Holy table napkin': 1, 'Magic whistle': 1 },
        };
        expect(next(sent)).toBe('ship-karamja');
        expect(next({ ...sent, at: [2760, 3200] })).toBe('to-heads');
    });
    test('after the Fisher King: the sacks; after Percival: the ship again', () => {
        const pack = { Coins: 290, 'Holy table napkin': 1, 'Magic whistle': 2 };
        expect(next({ text: textAt('grail_finding_percival'), pack, worn: ARMED.worn })).toBe('sacks');
        const sent = { text: textAt('grail_given_whistle'), worn: ARMED.worn };
        expect(next({ ...sent, pack: { ...pack, 'Magic whistle': 1 } })).toBe('ship-karamja');
        expect(next({ ...sent, pack: { ...pack, 'Holy grail': 1 } })).toBe('arthur-finish');
    });

    test('armour in the pack is worn again after the Fisher King', () => {
        const pack = { Coins: 290, 'Holy table napkin': 1, 'Magic whistle': 1 };
        const carried = { Excalibur: 1, 'Mithril platebody': 1, 'Mithril platelegs': 1 };
        const sent = { text: textAt('grail_given_whistle'), pack: { ...pack, ...carried } };
        expect(next(sent)).toBe('wear');
    });
    test('a lost whistle is fetched again after the Fisher King, from Karamja too', () => {
        const pack = { Coins: 290, 'Holy table napkin': 1 };
        for (const stage of ['grail_finding_percival', 'grail_given_whistle']) {
            const w = { text: textAt(stage), worn: ARMED.worn, pack };
            expect(next(w)).toBe('whistle-door');
            expect(next({ ...w, at: [2900, 3150] })).toBe('ship-musa-back');
        }
    });
    test('a restart that cannot read the journal waits until it can', () => {
        expect(next({ dialog: true })).toBe('settle-for-journal');
        expect(next({ modal: true })).toBe('settle-for-journal');
        expect(next({ inCombat: true })).toBe('settle-for-journal');
        expect(next({})).toBe('journal-read');
        const wait = holyGrail.phases.find(p => p.name === 'settle-for-journal')!;
        expect(wait.until!(view({}))).toBe(true);
        expect(wait.until!(view({ dialog: true }))).toBe(false);
    });
    test('armour carried but not worn goes to the bank before the Entrana boat', () => {
        const text = textAt('grail_spoken_merlin');
        expect(next({ text, pack: { Coins: 290, 'Mithril platebody': 1 } })).toBe('bank-arms');
    });
    test('a journal text the facts do not know fails the plan', () => {
        const known = holyGrail.requires!['a grail journal text the quest facts know']!;
        expect(known(view({}))).toBe(true);
        expect(known(view({ text: textAt('grail_started') }))).toBe(true);
        expect(known(view({ text: 'Something the scripts never print.' }))).toBe(false);
    });
    test('every phase that moves the stage is a phase of the plan', () => {
        const names = holyGrail.phases.map(p => p.name);
        expect(MOVERS.filter(m => !names.includes(m))).toEqual([]);
    });
});

// The ring's recorded miss (c5rune 2026-12-22T14-33-09, tick 2226): the bot at (2762,4694), the nearest maiden 6 south.
const maiden = (x: number, z: number) => ({ name: 'Grail Maiden', x, z });

describe('the grail bell', () => {
    const MISSED = [maiden(2764, 4688), maiden(2767, 4688), maiden(2760, 4686), maiden(2769, 4680)];
    const realm: World = {
        text: textAt('grail_spoken_crone'),
        age: 1,
        pack: { 'Grail bell': 1 },
        worn: ARMED.worn,
        at: [2764, 4693],
    };
    const params = (w: World) => {
        const p = holyGrail.phases.find(x => x.name === 'near-maiden')!.params as (v: PlanView) => unknown;
        return p(view(w));
    };

    test('waits outside the wall while none is within 4 tiles', () => {
        expect(next({ ...realm, npcs: MISSED })).toBe('maiden-wait');
        const wait = holyGrail.phases.find(p => p.name === 'maiden-wait')!;
        expect(wait.until!(view({ ...realm, npcs: MISSED }))).toBe(false);
        expect(wait.until!(view({ ...realm, npcs: [maiden(2762, 4690)] }))).toBe(true);
    });
    test('from where the ring was missed, one tile off the row, steps onto it first', () => {
        const missed: World = { ...realm, at: [2762, 4694], npcs: MISSED };
        expect(next(missed)).toBe('near-maiden');
        expect(params(missed)).toEqual({ to: { x: 2764, z: 4693 }, tolerance: 0 });
    });
    test('rings once one is within 4, the engine radius, in either direction', () => {
        expect(next({ ...realm, npcs: [...MISSED, maiden(2762, 4690)] })).toBe('ring');
        expect(next({ ...realm, npcs: [maiden(2760, 4697)] })).toBe('ring');
        expect(next({ ...realm, npcs: [maiden(2757, 4694)] })).toBe('maiden-wait');
    });
    test('walks along the row to a maiden who comes near it', () => {
        const npcs = [maiden(2771, 4689)];
        expect(next({ ...realm, npcs })).toBe('near-maiden');
        expect(params({ ...realm, npcs })).toEqual({ to: { x: 2771, z: 4693 }, tolerance: 0 });
    });
    test('from elsewhere in the realm walks to the ringing spot first', () => {
        const away: World = { ...realm, at: [2800, 4706] };
        expect(next(away)).toBe('near-maiden');
        expect(params(away)).toEqual({ to: { x: 2764, z: 4693 }, tolerance: 0 });
    });
    test('walks onto the row from a tile beside it, where the maiden is one tile too far', () => {
        const npcs = [maiden(2764, 4689)];
        const short: World = { ...realm, at: [2763, 4694], npcs };
        expect(next(short)).toBe('near-maiden');
        expect(params(short)).toEqual({ to: { x: 2764, z: 4693 }, tolerance: 0 });
        expect(next({ ...realm, at: [2764, 4693], npcs })).toBe('ring');
    });
    test('the wait for a maiden fails naming itself, three times over', () => {
        const wait = holyGrail.phases.find(p => p.name === 'maiden-wait')!;
        expect(wait.params).toEqual({ ticks: 200, orFail: true });
        expect([wait.onFail, wait.maxFails]).toEqual(['retry', 3]);
    });
    test('a ring that did nothing is tried again', () => {
        const ring = holyGrail.phases.find(x => x.name === 'ring')!;
        expect([ring.onFail, ring.maxFails]).toEqual(['retry', 8]);
    });
});

// The plan's own walk and wait phases under the runner, with a maiden who keeps drawing the bot from one end of the row
// to the other. The ring is a stand-in that does nothing ("Nothing happens."), retried like the real one.
const followMaiden = (walk: Phase) =>
    simulatePlan(
        definePlan({
            name: 'maidens',
            phases: [
                { ...walk, when: walkToMaiden },
                { ...phaseOf('maiden-wait'), when: v => !maidenNear(v) },
                phase(waitTask, { ticks: 2, orFail: true }, { name: 'ring', onFail: 'retry', maxFails: 100 }),
            ],
            until: v => v.runs('near-maiden') >= 6,
        }),
        {
            timeline: world()
                .player({ at: { x: 2767, z: 4693 } })
                .series(600, (w, i) => w.npc('Grail Maiden', Math.floor(i / 30) % 2 ? 2774 : 2760, 4689)),
            react: walking(),
        },
    );

describe('following a maiden who comes and goes', () => {
    test('the walks to and fro are no stall', async () => {
        const r = await followMaiden(phaseOf('near-maiden'));
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
    });
    test('as ordinary walks they would end the plan idle', async () => {
        const r = await followMaiden({ ...phaseOf('near-maiden'), follows: undefined });
        expect(r.result).toMatchObject({ status: 'failed', code: 'plan-idle' });
    });
});

describe('the Titan', () => {
    test('hurt or with no prayer, and out of food: out by the whistle, off for food, and in again only with some', () => {
        const pack = { 'Magic whistle': 2, 'Holy table napkin': 1, Coins: 200 };
        const by = { ...ready, pack };
        const [fight, out] = [phaseOf('titan'), phaseOf('titan-out')];
        expect(next(by)).toBe('titan');
        expect(at(by)(fight.until!)).toBe(false);
        for (const w of [
            { ...by, hp: 22, inCombat: true },
            { ...by, prayer: 0 },
            // a restart: the journal is unread
            { ...by, text: undefined, hp: 22, inCombat: true },
        ]) {
            expect(next(w)).toBe('titan-out');
            expect(at(w)(fight.until!)).toBe(true);
        }
        expect(out.params).toMatchObject({ escape: true });
        expect(next({ ...by, hp: 22, pack: { ...pack, Swordfish: 1 } })).toBe('titan');
        // on Karamja, HP grown back
        const back: World = { ...by, at: [2741, 3235] };
        expect(next(back)).toBe('ship-musa-back');
        expect(next({ ...back, pack: { ...pack, Swordfish: 5 } })).toBe('blow-in');
        expect(next({ ...back, pack: { ...pack, Coins: 10 } })).toBe('blow-in');
        expect(next({ ...by, at: [3028, 3216] })).toBe('titan-food');
    });
    const ready: World = { text: textAt('grail_spoken_crone'), age: 1, worn: ARMED.worn, at: [2792, 4722] };
    test('fought with both prayers flicked, and again after a fight that ran over', () => {
        expect(next(ready)).toBe('titan');
        expect(phaseOf('titan').params).toMatchObject({
            prayers: ['Protect from Melee', 'Ultimate Strength'],
            flick: 'Protect from Melee',
        });
        expect([phaseOf('titan').onFail, phaseOf('titan').maxFails]).toEqual(['retry', 3]);
    });
    test('level 120 is in reach of the Iron Man, combat 76 at this leg', () => {
        for (const name of ['titan', 'titan-melee'])
            expect(76 + (phaseOf(name).params as { maxLevelGap: number }).maxLevelGap).toBeGreaterThanOrEqual(120);
    });
    test('plain melee only with no point to switch a prayer on', () => {
        expect(phaseOf('titan-melee').when!(view(ready))).toBe(false);
        expect(next({ ...ready, prayer: 0, pack: { Swordfish: 1 } })).toBe('titan-melee');
    });
    test('the altar on the way below 10 points, not at 10', () => {
        const pack = { Coins: 230, Swordfish: 10, 'Holy table napkin': 1, 'Magic whistle': 2 };
        const bound: World = { text: textAt('grail_spoken_crone'), age: 1, worn: ARMED.worn, pack };
        expect(next({ ...bound, prayer: 9 })).toBe('titan-altar');
        expect(next({ ...bound, prayer: 10 })).toBe('ship-karamja');
    });
});

describe('stageStale', () => {
    const stale = stageStale('grail', ['merlin']);
    const read = { text: textAt('grail_started') };
    test('is due unread, after a mover, and after ten runs of anything', () => {
        expect(at({})(stale)).toBe(true);
        expect(at({ ...read, age: 1, last: 'merlin' })(stale)).toBe(true);
        expect(at({ ...read, age: 9, last: 'gear' })(stale)).toBe(false);
        expect(at({ ...read, age: 10, last: 'gear' })(stale)).toBe(true);
    });
    test('waits while a dialog or modal is open, or in combat', () => {
        for (const blocked of [{ dialog: true }, { modal: true }, { inCombat: true }])
            expect(at(blocked)(stale)).toBe(false);
    });
});

test('back from the High Priest, an account without a Pestle goes round by Frincos, once', () => {
    const back = { text: textAt('grail_spoken_crone'), at: [2851, 3349] as const, pack: { Coins: 260 } };
    expect(next({ ...back, bank: {} })).toBe('pestle');
    expect(next({ ...back, bank: {}, ran: ['pestle'], failed: ['pestle'] })).toBe('entrana-back');
    // his shop is on the island too: the way on is the Monk's boat
    expect(next({ ...back, at: [2807, 3343], bank: {}, ran: ['pestle'] })).toBe('entrana-back');
    expect(next({ ...back, bank: { 'Pestle and mortar': 1 } })).toBe('entrana-back');
    expect(next(back)).toBe('entrana-back');
});
