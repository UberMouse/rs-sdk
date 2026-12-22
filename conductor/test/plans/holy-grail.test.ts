// Holy Grail picks its step by the stage its journal shows (lib/quest-stage.ts), not by the items held.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { QuestFacts } from '../../../wiki/world/quest-facts/types';
import type { PlanView } from '../../lib/plan';
import { stageIn, stageIs, stageStale, stagesSeen } from '../../lib/quest-stage';
import holyGrail, { MOVERS } from '../../plans/holy-grail';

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
    prayer?: number;
}
const view = (w: World): PlanView => {
    const { tab = 'started', text, age = 0, last, pack = {}, worn = [], at = [2757, 3500] } = w;
    const { dialog = false, modal = false, inCombat = false, npcs = [], prayer = 43 } = w;
    const count = (n: string | RegExp) =>
        Object.entries(pack)
            .filter(([k]) => (typeof n === 'string' ? k.toLowerCase() === n.toLowerCase() : n.test(k)))
            .reduce((a, [, c]) => a + c, 0);
    return {
        inv: count,
        held: (n: string | RegExp) => count(n) > 0,
        quest: () => tab,
        questStarted: () => tab === 'started',
        questDone: () => tab === 'done',
        journalText: () => text,
        journalAge: () => (text === undefined ? undefined : age),
        last: last ? { phase: last, status: 'done' } : undefined,
        runs: () => 0,
        x: at[0],
        z: at[1],
        floor: at[2] ?? 0,
        free: 28 - Object.keys(pack).length,
        state: {
            player: { worldX: at[0], worldZ: at[1], level: at[2] ?? 0, combat: { inCombat } },
            inventory: Object.entries(pack).map(([name, c], slot) => ({ slot, id: slot, name, count: c })),
            equipment: worn.map((name, slot) => ({ slot, id: slot, name, count: 1 })),
            skills: [{ name: 'Prayer', level: prayer, baseLevel: 43, experience: 0 }],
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
        at: [2762, 4694],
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
    test('rings once one is within 4, the engine radius, in either direction', () => {
        expect(next({ ...realm, npcs: [...MISSED, maiden(2762, 4690)] })).toBe('ring');
        expect(next({ ...realm, npcs: [maiden(2758, 4698)] })).toBe('ring');
        expect(next({ ...realm, npcs: [maiden(2757, 4694)] })).toBe('maiden-wait');
    });
    test('walks along the row to a maiden who comes near it', () => {
        const npcs = [maiden(2771, 4689)];
        expect(next({ ...realm, npcs })).toBe('near-maiden');
        expect(params({ ...realm, npcs })).toEqual({ to: { x: 2771, z: 4693 }, tolerance: 1 });
    });
    test('from elsewhere in the realm walks to the ringing spot first', () => {
        const away: World = { ...realm, at: [2800, 4706] };
        expect(next(away)).toBe('near-maiden');
        expect(params(away)).toEqual({ to: { x: 2764, z: 4693 }, tolerance: 1 });
    });
    test('a ring that did nothing is tried again', () => {
        const ring = holyGrail.phases.find(x => x.name === 'ring')!;
        expect([ring.onFail, ring.maxFails]).toEqual(['retry', 8]);
    });
});

describe('the Titan', () => {
    const ready: World = { text: textAt('grail_spoken_crone'), age: 1, worn: ARMED.worn, at: [2792, 4722] };
    test('fought praying while there is a point to switch a prayer on, else plain', () => {
        expect(next(ready)).toBe('titan');
        expect(next({ ...ready, prayer: 0 })).toBe('titan-melee');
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
