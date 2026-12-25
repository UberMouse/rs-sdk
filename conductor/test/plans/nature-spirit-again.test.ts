// nature-spirit begun again from each stage of the ritual, by the rules of quest_druidspirit.rs2, filliman.rs2 and drezel.rs2,
// up to the ritual. A death takes the chat, the mirror, the scrolls and the fungus; the quest's journal is all that tells then.
import { describe, expect, test } from 'bun:test';
import { configId } from '../../lib/packs';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/nature-spirit';
import { ended } from '../view';
import { world } from '../world';

const NAMES = {
    mirror: 'Mirror',
    filliman_journal: 'Journal',
    bloom_spell: 'Druidic spell',
    used_bloom_spell: 'A used spell',
    mortmyremushroom: 'Mort myre fungi',
    silver_sickle: 'Silver sickle',
} as const;
type Obj = keyof typeof NAMES;
interface Game {
    stage: number;
    nature: boolean;
    spirit: boolean;
    pack: Obj[];
    at: [x: number, z: number];
}
const ISLAND: Game['at'] = [3440, 3335];
const LOGS: Game['at'] = [3440, 3349];
const DREZEL: Game['at'] = [3440, 9889];
const BANK: Game['at'] = [3441, 3327];

/** The lines the plan goes by, as druidspirit_journal.rs2 adds them stage by stage. */
const journalOf = ({ stage, nature, spirit }: Game) =>
    [
        [5, 'agreed to look for a Druid called Filliman Tarlock.'],
        [25, "I managed to convince Filliman that he's a ghost."],
        [30, "I've given Filliman his journal."],
        [35, "I've agreed to help Filliman become a nature spirit."],
        [40, "I've been blessed at the temple by Drezel."],
        [45, "I've cast the bloom spell in the swamp."],
        [50, 'I collected a Mort Myre Fungi.'],
        [nature && stage < 60 ? 50 : 99, 'The Mort Myre Fungi was absorbed into the nature stone'],
        [spirit && stage < 60 ? 50 : 99, 'The spell scroll was absorbed into the spirit stone I think'],
        [60, 'I managed to get all the required items that Filliman asked for.'],
    ]
        .filter(([from]) => stage >= Number(from))
        .map(([, line]) => line)
        .join(' ');

/** Plays the plan until the ritual is done; the phases it took. `begun`: by this run, which then never reads the journal. */
function play(from: Game, begun = false): string[] {
    const g = structuredClone(from);
    const [text, path] = [begun ? undefined : journalOf(g), [] as string[]];
    const [ran, dialogs, messages] = [new Map(begun ? [['start', 1]] : []), [] as string[], [] as [string, number][]];
    let [tick, filliman, bloom] = [1000, false, 0];
    const has = (o: Obj) => g.pack.includes(o);
    const lose = (o: Obj) => {
        if (!has(o)) throw new Error(`no ${o} for ${path.at(-1)}: ${path.join(' ')}`);
        g.pack.splice(g.pack.indexOf(o), 1);
    };
    const nothing = (why: string) => {
        throw new Error(`${why}: ${path.join(' ')}`);
    };
    const talk = (asks: string) => {
        filliman = true;
        if (g.stage >= 60) return;
        if (g.stage === 50) g.stage = 55;
        const scroll = [35, 40, 45].includes(g.stage) || (g.stage === 55 && asks.includes('another bloom scroll'));
        if (g.stage <= 20) {
            g.stage = 20;
            dialogs.push("Don't be silly now! That in no way reflects the truth!");
        } else if (g.stage === 30 && asks.includes('How can I help')) {
            g.stage = 35;
            g.pack.push('bloom_spell');
        } else if (scroll && !has('bloom_spell')) g.pack.push('bloom_spell');
        else if (g.stage === 55 && asks.includes('solved the puzzle') && g.nature && g.spirit) {
            g.stage = 60;
            dialogs.push('Aha, everything seems to be in place!');
        }
    };
    const walks: Record<string, Game['at']> = {
        pass: [3440, 3400],
        'to-bank': BANK,
        'jump-in': ISLAND,
        'after-jump-in': ISLAND,
        'jump-out': BANK,
        'after-jump-out': BANK,
        'to-logs': LOGS,
        'settle-a': [3440, 3352],
        'settle-b': LOGS,
    };
    while (g.stage < 60) {
        if (path.length > 60) nothing('goes round');
        let w = world()
            .levels({}, 85)
            .quests({ priestperil: 'done', zanaris: 'done', druidspirit: 'started' })
            .equipment({ name: 'Ghostspeak amulet', id: 552 }, { name: 'Dragon dagger', id: 1215 })
            .player({ at: { x: g.at[0], z: g.at[1] } });
        for (const o of new Set(g.pack))
            w = w.inv(NAMES[o], g.pack.filter(p => p === o).length, { id: configId('obj', o)! });
        for (const d of dialogs) w = w.recentDialog([d]);
        for (const [m, t] of messages) w = w.tick(t).message(m);
        w = w.tick(tick);
        if (filliman && g.at[1] === ISLAND[1]) w = w.npc('Filliman Tarlock', 3440, 3336);
        if (bloom > tick) w = w.loc('Fungi on log', 3439, 3348);
        const last = path.at(-1);
        const v = planView(w.build(), {
            def: plan,
            summaries: new Map(plan.phases.map(p => [p.name, ended(ran.get(p.name) ?? 0)])),
            last: last ? ({ phase: last, status: 'done' } as never) : null,
            bank: null,
            journal: { text: () => text, age: () => (begun ? undefined : 1) } as never,
            slayer: undefined,
        });
        const phase = plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v));
        if (!phase) return nothing('nothing to do') as never;
        const { name, params } = phase;
        path.push(name);
        const asks = JSON.stringify(typeof params === 'function' ? params(v) : params);
        ran.set(name, (ran.get(name) ?? 0) + 1);
        tick += 5;
        if (walks[name]) g.at = walks[name];
        else if (name.startsWith('mirror-pickup')) g.pack.push('mirror');
        else if (name === 'search-tree') {
            if (g.stage >= 30 || has('filliman_journal')) nothing('the tree gives none');
            g.pack.push('filliman_journal');
        } else if (name === 'mirror') {
            if (g.stage !== 20) nothing('he knows he is dead');
            g.stage = 25;
            dialogs.push('Now, where did I put my journal?');
        } else if (name === 'journal') {
            lose('filliman_journal');
            if (g.stage < 25) nothing('not yet');
            g.stage = 30;
            dialogs.push('My journal! That should help to collect my thoughts.');
            talk(asks);
        } else if (name === 'bless') {
            if (g.stage !== 35) nothing('nothing to bless');
            [g.stage, g.at] = [40, DREZEL];
            dialogs.push("There you go my friend, you're now blessed.");
        } else if (name === 'cast-spell') {
            if (g.stage < 40) nothing('not blessed');
            lose('bloom_spell');
            g.pack.push('used_bloom_spell');
            g.stage = Math.max(45, g.stage);
            messages.push(['You cast the spell in the swamp.', tick]);
            bloom = tick + 25;
        } else if (name === 'pick-first') {
            g.stage = Math.max(50, g.stage);
            g.pack.push('mortmyremushroom');
            bloom = 0;
        } else if (name === 'nature-stone') {
            lose('mortmyremushroom');
            if (g.nature || g.stage < 50) nothing('the stone takes none');
            g.nature = true;
        } else if (name.startsWith('spirit-stone')) {
            lose(name === 'spirit-stone' ? 'used_bloom_spell' : 'bloom_spell');
            if (g.spirit) nothing('the stone has one');
            g.spirit = true;
        } else if (name === 'ghost-talk' || name.startsWith('summon')) talk(asks);
        else if (['help', 'spell-again', 'puzzle'].includes(name)) talk(asks);
        else nothing('not of the ritual');
    }
    return path;
}

/** Back at the barrier with a new sickle, the rest lost. */
const dead = (stage: number, nature = false, spirit = false): Game => ({
    stage,
    nature,
    spirit,
    pack: ['silver_sickle'],
    at: DREZEL,
});

describe('nature-spirit begun again', () => {
    test.each([
        ['5', dead(5)],
        ['20', dead(20)],
        ['25', dead(25)],
        ['30', dead(30)],
        ['35', dead(35)],
        ['40', dead(40)],
        ['45', dead(45)],
        ['50', dead(50)],
        ['55', dead(55)],
        ['55, the nature stone set', dead(55, true)],
        ['55, the spirit stone set', dead(55, false, true)],
        ['55, both set', dead(55, true, true)],
    ])('after a death at stage %s it gets to the ritual', (_, from) => {
        expect(play(from).at(-1)).toBe('puzzle');
    });

    test.each([
        ['25, the journal found', { ...dead(25), pack: ['silver_sickle', 'mirror', 'filliman_journal'] }],
        ['35, the fresh scroll', { ...dead(35), pack: ['silver_sickle', 'mirror', 'bloom_spell'] }],
        ['40, the fresh scroll', { ...dead(40), pack: ['silver_sickle', 'mirror', 'bloom_spell'] }],
        ['45, the scroll cast', { ...dead(45), pack: ['silver_sickle', 'mirror', 'used_bloom_spell'] }],
        ['50, all of it', { ...dead(50), pack: ['silver_sickle', 'mirror', 'used_bloom_spell', 'mortmyremushroom'] }],
        [
            '50, one stone set, on the island',
            { ...dead(50, true), pack: ['silver_sickle', 'mirror', 'used_bloom_spell'], at: ISLAND },
        ],
        ['50, only the fungus kept', { ...dead(50), pack: ['silver_sickle', 'mortmyremushroom'] }],
    ] as [string, Game][])('with its pack fetched from the bank at stage %s too', (_, from) => {
        expect(play(from).at(-1)).toBe('puzzle');
    });

    test('begun by this run it needs no journal', () => {
        expect(play(dead(5), true).at(-1)).toBe('puzzle');
    });

    test('past the ritual a bot that died goes straight into the grotto', () => {
        const w = world()
            .levels({}, 85)
            .quests({ priestperil: 'done', druidspirit: 'started' })
            .equipment({ name: 'Ghostspeak amulet', id: 552 })
            .player({ at: { x: 3440, z: 3335 } })
            .inv('Silver sickle', 1, { id: 2961 });
        const v = planView(w.build(), {
            def: plan,
            summaries: new Map(plan.phases.map(p => [p.name, ended(0)])),
            last: null,
            bank: null,
            journal: { text: () => journalOf(dead(60)), age: () => 1 } as never,
            slayer: undefined,
        });
        expect(plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name).toBe('grotto-enter');
    });

    test('after the third ghast a bot that lost pouch and sickle goes to Filliman, and one that killed two does not', () => {
        const DONE =
            "I've killed two ghasts now. I've killed three ghasts now. I should tell Filliman that I've killed the three ghasts.";
        const TWO = "Filliman asked me to kill three ghasts. I've killed two ghasts, I have another one to kill.";
        const blessed = 'Filliman has blessed the silver sickle for me. ';
        const at = (x: number, z: number, text: string, ran: string[] = [], bank: Record<string, number> = {}) => {
            const w = world()
                .levels({}, 85)
                .quests({ priestperil: 'done', druidspirit: 'started' })
                .equipment({ name: 'Ghostspeak amulet', id: 552 }, { name: 'Dragon dagger', id: 1215 })
                .player({ at: { x, z } });
            const v = planView(w.build(), {
                def: plan,
                summaries: new Map(plan.phases.map(p => [p.name, ended(ran.includes(p.name) ? 1 : 0)])),
                last: null,
                bank: new Map(Object.entries(bank)),
                journal: { text: () => blessed + text, age: () => 1 } as never,
                slayer: undefined,
            });
            const next = plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
            return plan.until!(v) ? 'over' : next;
        };
        expect(at(3222, 3218, TWO, ['refit'])).toBe('over');
        expect(at(3222, 3218, DONE, ['refit'])).toBe('back-to-barrier');
        expect(at(...DREZEL, DONE)).toBe('pass');
        // the kit another leg banked is not fetched for him
        expect(at(3440, 3400, DONE, [], { 'Druid pouch': 1, 'Silver sickle(b)': 1 })).toBe('to-bank');
        expect(at(...BANK, DONE)).toBe('jump-in');
        expect(at(...ISLAND, DONE)).toBe('finish-enter');
        expect(at(3441, 9737, DONE)).toBe('grotto-talk');
    });
});
