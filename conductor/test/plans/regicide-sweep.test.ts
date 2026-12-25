// Every state a run of Regicide comes through, and from each: a restart, a death, and each quest item lost. At the end what
// a run on paper does not come to.
import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { COAL_BEATS } from '../../lib/regicide-still';
import plan from '../../plans/regicide';
import { type QuestCase, questNext, questView, type Spot } from './quest-next';
import {
    type Act,
    atStage,
    attacked,
    bankBut,
    dead,
    dropped,
    fetch,
    filled,
    gain,
    give,
    giveIfRoom,
    has,
    need,
    newRun,
    type PaperQuest,
    type PaperWorld,
    plainRun,
    play,
    restarted,
    stuckFrom,
    stuckLosing,
    lacking,
    spend,
    take,
} from './quest-world';

/** A column plays the quest on from every state of a run: seconds of work, and more on a busy machine. */
setDefaultTimeout(60_000);

const PASS_KIT = ['willow_shortbow', 'bronze_arrow:10', 'tinderbox', 'rope', 'spade'];
const RUNES = ['lawrune:4', 'airrune:6', 'waterrune:4'];
const WOOL = Array.from({ length: 4 }, () => 'ball_of_wool');
const COAL = COAL_BEATS.map(() => 'coal');
const KEEPS =
    /^(regicide_|limestone|raw_rabbit|cooked_rabbit|pestle|pot_empty|coal|willow_shortbow|bronze_arrow|tinderbox|rope|spade|ball_of_wool|lawrune|airrune|waterrune)/;
const MESSAGE = 'regicide_iorwerth_message';
const FUSED = 'regicide_barrel_lid_fused';
const near = (w: PaperWorld, [x, z]: Spot, within: number) =>
    Math.max(Math.abs(w.at[0] - x), Math.abs(w.at[1] - z)) <= within;
const AMBUSH: Spot = [2230, 3149];
const CAMP_GATE: Spot = [2188, 3171];

const teleport =
    (spell: 'falador' | 'ardougne'): Act =>
    w => {
        const [law, water] = spell === 'falador' ? [1, 1] : [2, 2];
        spend(w, 'lawrune', law);
        spend(w, 'waterrune', water);
        if (spell === 'falador') spend(w, 'airrune', 3);
        w.at = spell === 'falador' ? [2965, 3379] : [2662, 3305];
    };
const drops =
    (item: string): Act =>
    w =>
        gain(w, item);
const poorCook = (w: PaperWorld) => (w.levels?.Cooking ?? 60) < 34;
const gives =
    (item: string): Act =>
    w =>
        give(w, item);
const turns =
    (from: string[], to: string[], tools: string[] = []): Act =>
    w => {
        need(w, ...tools);
        take(w, ...from);
        gain(w, ...to);
    };
const nothing: Act = () => {};
const moves =
    (first: number, then: number): Act =>
    w => {
        atStage(w, first);
        w.stage = then;
    };
const kill: Act = w => {
    w.bits.delete('ambush');
    w.bits.delete('camp-guard');
    if (w.stage === 8) w.stage = 9;
};
const scouts: Act = w => {
    if (w.stage !== 2) return;
    w.stage = 3;
    w.run.heard.push('You should speak with Lord Iorwerth');
};

const regicide: PaperQuest = {
    plan,
    id: 'regicide',
    complete: 15,
    also: w => {
        if (w.stage === 5)
            return ["The tracker didn't trust me and asked for some proof that I had been sent by Lord Iorwerth."];
        if (w.stage !== 11) return [];
        return has(w, FUSED)
            ? [
                  'Lord Iorwerth has given me a book. It may be of help. The book talks of things that go bang.',
                  'The bomb was quite hard to make but I have it now. Now I just need a way to give Tyras my gift.',
              ]
            : [
                  "Lord Iorwerth has given me a book. It may be of help. The book talks of things that go bang but I don't know about this... I need to talk to a chemist.",
              ];
    },
    npcs: w =>
        (w.bits.has('ambush') && near(w, AMBUSH, 12)) || (w.bits.has('camp-guard') && near(w, CAMP_GATE, 12))
            ? ['Tyras guard']
            : [],
    acts: {
        'journal-fight': w => (w.run.read = { stage: w.stage, also: regicide.also(w), age: 0 }),
        'journal-read': w => (w.run.read = { stage: w.stage, also: regicide.also(w), age: 0 }),
        'journal-guard': w => (w.run.read = { stage: w.stage, also: regicide.also(w), age: 0 }),
        // --- outside ---
        'kit-room': bankBut,
        kit: w => {
            w.at = [2616, 3332];
            fetch(w, [...PASS_KIT, ...WOOL, 'adamant_pickaxe', ...RUNES], 12);
        },
        'kit-again': w => {
            w.at = [2616, 3332];
            fetch(w, [...PASS_KIT, ...RUNES], 12);
        },
        bench: w => {
            w.at = [3013, 3355];
            w.pack = w.pack.filter(i => KEEPS.test(i) && !PASS_KIT.includes(i) && !WOOL.includes(i));
            fetch(w, ['pestle_and_mortar', 'pot_empty', ...COAL, ...RUNES], 3);
        },
        'to-castle': w => (w.at = [2578, 3296]),
        messenger: w => {
            atStage(w, 0);
            w.stage = 1;
            give(w, 'regicide_quest_kings_summons');
        },
        lathas: w => {
            atStage(w, 1);
            w.at = [2578, 3293, 1];
            w.stage = 2;
        },
        scroll: w => take(w, 'regicide_quest_kings_summons'),
        // --- the way in ---
        enter: w => (w.at = [2494, 9716]),
        pass: w => {
            need(w, 'willow_shortbow', 'bronze_arrow', 'tinderbox', 'spade');
            take(w, 'rope');
            w.at = [2145, 4647, 1];
        },
        'temple-door': w => (w.at = [2007, 4711, 1]),
        voyage: w => (w.at = [2314, 9623]),
        'cave-exit': w => (w.at = [2312, 3216]),
        slot: dropped,
        // --- the forest ---
        walk: (w, params) => {
            const { spot, dense } = params as { spot: { x: number; z: number }; dense: boolean };
            if (dense && w.stage < 8) throw new Error('the tracker has not shown the way');
            w.at = [spot.x, spot.z];
            scouts(w, params);
            // once in an account's life
            if (w.stage === 8 && !w.bits.has('seen') && near(w, AMBUSH, 6)) {
                w.bits.add('seen');
                w.bits.add('ambush');
            }
            // his meal is over once the bot squeezes through the wood beside him, on the way in
            if (w.stage === 9 && near(w, [2188, 3168], 2)) w.stage = 10;
        },
        idris: scouts,
        'idris-again': scouts,
        iorwerth: moves(3, 4),
        barrel: drops('regicide_barrel_empty'),
        cloth: turns(WOOL, ['regicide_cloth']),
        'raw-rabbit': w => gain(w, ...Array.from({ length: poorCook(w) ? 3 : 1 }, () => 'raw_rabbit')),
        // asked again he says the same (regicide_camp_tracker.rs2)
        tracker: w => {
            atStage(w, 4, 5);
            w.stage = 5;
        },
        pendant: w => {
            atStage(w, 5);
            giveIfRoom(w, 'regicide_crystal_pendant');
        },
        'pendant-shown': w => {
            atStage(w, 5);
            need(w, 'regicide_crystal_pendant');
            w.stage = 6;
        },
        tracks: moves(6, 7),
        'tracker-way': moves(7, 8),
        tar: turns(['regicide_barrel_empty'], ['regicide_barrel_tar']),
        sulphur: gives('regicide_sulphar'),
        'ambush-look': nothing,
        guard: w => {
            if (!w.bits.has('ambush')) throw new Error('nobody to fight');
            kill(w, {});
        },
        'camp-gate': w => {
            atStage(w, 8);
            w.bits.add('camp-guard');
        },
        'camp-guard': w => {
            if (!w.bits.has('camp-guard')) throw new Error('nobody to fight');
            kill(w, {});
        },
        camp: nothing,
        'camp-seen': w => (w.run.read = { stage: w.stage, also: regicide.also(w), age: 0 }),
        book: w => {
            atStage(w, 10, 11);
            w.stage = 11;
            giveIfRoom(w, 'regicide_alchemy');
        },
        limestone: w => {
            need(w, 'adamant_pickaxe');
            give(w, 'limestone');
        },
        // --- the bomb ---
        'to-falador': teleport('falador'),
        'home-first': teleport('ardougne'),
        'for-the-kit': teleport('ardougne'),
        'to-ardougne': teleport('ardougne'),
        quicklime: w => {
            turns(['limestone'], ['regicide_quicklime'])(w, {});
            w.at = [2974, 3368];
        },
        'lime-dust': turns(['regicide_quicklime', 'pot_empty'], ['regicide_quicklime_dust'], ['pestle_and_mortar']),
        'sulphur-dust': turns(['regicide_sulphar'], ['regicide_sulphar_dust'], ['pestle_and_mortar']),
        // a poor cook burns two of three
        rabbit: w => {
            const burnt = poorCook(w) && w.pack.filter(i => i === 'raw_rabbit').length > 1;
            turns(['raw_rabbit'], burnt ? [] : ['cooked_rabbit'])(w, {});
            w.at = [2970, 3207];
        },
        naphtha: w => {
            turns(['regicide_barrel_tar', ...COAL], ['regicide_barrel_naphtha'])(w, {});
            w.at = [2928, 3211];
        },
        'lime-in': turns(
            ['regicide_quicklime_dust', 'regicide_barrel_naphtha'],
            ['regicide_barrel_naphtha_quicklime_mix'],
        ),
        'sulphur-in': turns(
            ['regicide_sulphar_dust', 'regicide_barrel_naphtha_quicklime_mix'],
            ['regicide_barrel_lid'],
        ),
        fuse: turns(['regicide_cloth', 'regicide_barrel_lid'], [FUSED]),
        // --- the catapult ---
        'rabbit-given': w => {
            take(w, 'cooked_rabbit');
            w.bits.add('fed');
        },
        catapult: w => {
            need(w, FUSED);
            if (!w.bits.has('fed')) {
                w.run.heard.push("Oi! Don't mess with that.");
                throw new Error('the guard does not look away');
            }
            take(w, FUSED);
            w.stage = 12;
            w.at = [2314, 4550];
        },
        shot: nothing,
        scene: w => (w.at = [2183, 3186]),
        report: w => {
            atStage(w, 12, 13, 14);
            w.stage = Math.max(w.stage, 13);
            give(w, MESSAGE);
        },
        // --- the end ---
        home: teleport('ardougne'),
        arianwyn: w => {
            w.at = [2588, 3299];
            if (w.stage !== 13) return;
            need(w, MESSAGE);
            w.stage = 14;
            w.run.heard.push("Deliver your message, act normal. We'll be in touch.");
        },
        'to-arianwyn': nothing,
        'lathas-end': w => {
            atStage(w, 14);
            take(w, MESSAGE);
            w.stage = 15;
        },
    },
};
const start = (pack: string[] = []): PaperWorld => ({
    at: [2616, 3332],
    stage: 0,
    bits: new Set(),
    pack,
    worn: ['rune_scimitar', 'rune_platebody'],
    run: newRun(),
});
/**
 * What the quest itself gives, and may be missing. Not the runes, the tools and the kit: nothing takes them but a death, and
 * the forest sells none.
 */
const QUEST_ITEMS = /^(regicide_|limestone|raw_rabbit|cooked_rabbit)/;

const { states } = plainRun(regicide, start());
const stuck = (of: (w: PaperWorld) => PaperWorld[]) => stuckFrom(regicide, states, of);

const lobsters = (w: PaperWorld, n: number): PaperWorld => {
    const next = restarted(w);
    const rest = next.pack.filter(i => i !== 'swordfish');
    next.pack = [...rest, ...Array.from({ length: Math.min(n, 28 - rest.length) }, () => 'lobster')];
    return next;
};

describe('regicide: from every state of a run', () => {
    // the first state restarted is the plain run
    test('restarted', () => expect(stuck(w => [restarted(w)])).toEqual([]));
    test('restarted once the ambush is gone, and with the guard at the catapult hungry again', () =>
        expect(stuck(w => [lacking(restarted(w), 'ambush'), lacking(restarted(w), 'fed')])).toEqual([]));
    test('restarted with a pack full of food at the start', () =>
        expect(play(regicide, start(Array.from({ length: 28 }, () => 'shark'))).stuck).toBeUndefined());
    test('restarted under attack', () => expect(stuck(w => [attacked(w)])).toEqual([]));
    test('restarted with every slot taken', () => expect(stuck(w => [filled(restarted(w))])).toEqual([]));
    test('a cook who burns two of three rabbits', () => {
        const poor = plainRun(regicide, { ...start(), levels: { Cooking: 20 } });
        expect(poor.stuck).toBeUndefined();
        // no second trip for a rabbit while one is left
        expect(poor.path.filter(p => p === 'raw-rabbit').length).toBe(1);
        expect(stuckFrom(regicide, poor.states, w => [restarted(w)])).toEqual([]);
    });
    test('restarted with no food, a little of another fish, or a pack full of it', () => {
        expect(stuck(w => [0, 2, 28].map(n => lobsters(w, n)))).toEqual([]);
    });
    test('dead', () => expect(stuck(w => [dead(w), lacking(dead(w), 'ambush', 'fed')])).toEqual([]));
    test('each quest item lost', () => expect(stuckLosing(regicide, states, QUEST_ITEMS)).toEqual([]));
});

/** What `bankNeeds` insists on. */
const asked = (c: QuestCase) => {
    const v = questView('regicide', 15)(c);
    return plan.bankNeeds!.filter(n => !n.optional && !n.unless?.(v)).map(n => n.label ?? `${n.item}`);
};

describe('regicide: what the run on paper does not come to', () => {
    const next = questNext(plan, 'regicide', 15);
    const CASTLE: Spot = [2578, 3296];
    const ARDOUGNE: Spot = [2616, 3332];
    const pack = [...PASS_KIT, ...RUNES, ...WOOL, 'adamant_pickaxe', ...Array.from({ length: 8 }, () => 'swordfish')];

    test('the messenger comes within 1,200 ticks of the login or not at all: the wait ends', () => {
        const c = { at: CASTLE, stage: 0, pack };
        expect(next({ ...c, at: ARDOUGNE })).toBe('to-castle');
        expect(next(c)).toBe('messenger');
        expect(next({ ...c, tick: 1300 })).toBeUndefined();
        expect(next({ at: ARDOUGNE, stage: 0, tick: 1300 })).toBeUndefined();
        expect(next({ ...c, npcs: ['Kings messenger'] })).toBe('messenger-here');
        // another player's: he is left alone, the wait goes on, and it still ends in time
        const other = { ...c, npcs: ['Kings messenger'], heard: ['I have no business with you.'] };
        expect(next(other)).toBe('messenger');
        expect(next({ ...other, tick: 1300 })).toBeUndefined();
    });

    test('into the Pass neither bare, nor without the way home, nor with too few arrows', () => {
        const c = { at: CASTLE, stage: 2, pack };
        expect(next(c)).toBe('enter');
        expect(next({ ...c, stripped: true })).toBe('gear');
        expect(next({ ...c, pack: [], stripped: true })).toBe('gear');
        expect(next({ ...c, stripped: true, spare: 0 })).toBeUndefined();
        expect(next({ ...c, pack: pack.filter(i => i !== 'lawrune:4') })).toBe('kit');
        expect(next({ ...c, pack: pack.map(i => (i === 'bronze_arrow:10' ? 'bronze_arrow:3' : i)) })).toBe('kit');
    });

    test('no air runes left for Falador: by Ardougne, which needs none', () => {
        const got = ['regicide_barrel_tar', 'regicide_sulphar', 'regicide_cloth', 'raw_rabbit', 'limestone'];
        const short = { stage: 11, pack: [...got, 'regicide_alchemy', 'lawrune:2', 'waterrune:2'] };
        expect(next({ ...short, at: [2205, 3254] })).toBe('home-first');
        expect(next({ ...short, at: ARDOUGNE })).toBe('quicklime');
    });

    test('nobody lies in wait any more: the guard at the gate of the camp, and him first when he hits already', () => {
        const got = ['regicide_barrel_tar', 'regicide_sulphar', 'regicide_cloth', 'raw_rabbit'];
        const c = { at: [2188, 3171] as Spot, stage: 8, pack: got, tried: ['ambush-look'] };
        expect(next(c)).toBe('camp-gate');
        expect(next({ ...c, last: 'camp-gate', npcs: ['Tyras guard'] })).toBe('camp-guard');
        const hit = { ...c, tried: [], npcs: ['Tyras guard'], attacked: true };
        expect(next(hit)).toBe('camp-guard');
        expect(next({ ...hit, read: null })).toBe('journal-fight');
    });

    const BOMB = 'regicide_barrel_lid_fused';
    test('a restart after the meal shoots; a guard who still waits for it gets one', () => {
        const c = { at: [2183, 3186] as Spot, stage: 11, pack: [BOMB] };
        expect(next(c)).toBe('catapult');
        const heard = ["Oi! Don't mess with that."];
        expect(next({ ...c, heard })).toBe('walk');
        expect(next({ ...c, pack: [BOMB, 'raw_rabbit', ...RUNES], heard })).toBe('to-falador');
    });

    // a list the paper world does not read: the plan ends on it at the first bank a restart opens
    test('what is used up is asked for no more: coal at the bench, and all of the bomb in the bank', () => {
        const rest = ['regicide_quicklime_dust', 'regicide_sulphar_dust', 'regicide_cloth', 'cooked_rabbit'];
        const mixing = ['regicide_barrel_naphtha', ...rest, 'regicide_alchemy'];
        expect(next({ at: [2928, 3211], stage: 11, pack: mixing })).toBe('lime-in');
        const made = asked({ at: ARDOUGNE, stage: 11, pack: [BOMB, 'cooked_rabbit'] });
        for (const used of ['a pickaxe', 'Ball of wool', 'Pestle and mortar', 'Pot', 'Coal'])
            expect(made).not.toContain(used);
        expect(asked({ at: ARDOUGNE, stage: 13, pack: ['regicide_iorwerth_message'] })).toEqual([]);
    });

    test('a pit is climbed out of by the walk', () =>
        expect(next({ at: [2313, 9657], stage: 4, pack: ['regicide_barrel_empty', 'regicide_cloth'] })).toBe('walk'));
});
