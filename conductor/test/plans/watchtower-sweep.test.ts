// The states a run of Watchtower comes through, and from them a restart, a death, a fight, a full pack, and things lost or left
// in the bank; and its odd cases. A start costs some 25 ms, so a kind takes only the states where it can turn out another way.
import { describe, expect, test } from 'bun:test';
import { dead, filledWith, play, type PaperQuest, restarted, take } from './paper-quest';
import {
    type Bits,
    CRYSTALS,
    enclave,
    fresh,
    generic,
    JOURNAL,
    plain,
    shown,
    stuck,
    type W,
    watchtower,
    whole,
    WORDS,
} from './watchtower-paper';

const WORLDS = whole.states.map(s => s.world);
/** The tick of a state: which it is of the run. */
const at = (w: W) => WORLDS.findIndex(o => o.run.tick === w.run.tick);
/** The first and the last state of each thing's time in the pack: won or bought, and about to be used. */
const ENDS = new Map<number, string[]>();
for (const item of new Set(WORLDS.flatMap(w => w.pack))) {
    const held = WORLDS.flatMap((w, i) => (w.pack.includes(item) ? [i] : []));
    for (const i of new Set([held[0]!, held.at(-1)!])) ENDS.set(i, [...(ENDS.get(i) ?? []), item]);
}
/** The states where food can turn the run: at a bank, before a fight, and where the next act puts something into the pack. */
const HUNGRY = new Set(
    whole.states.flatMap(({ phase }, i) =>
        ['left', 'kit', 'gorad'].includes(phase) ||
        phase.startsWith('shaman-') ||
        WORLDS[i + 1]?.pack.some(e => !WORLDS[i]!.pack.includes(e))
            ? [i]
            : [],
    ),
);
const without = (w: W, item: string) => {
    const next = restarted(watchtower, w);
    take(next, item.split(':')[0]!);
    return next;
};
/** The next leg banked these on its way, and this one begins again at that bank. */
const banked = (w: W, items: string[]): W => {
    const next = restarted(watchtower, w);
    next.at = [2612, 3092, 0];
    next.bits.foe = '';
    next.bits.banked = next.pack.filter(e => items.includes(e));
    next.pack = next.pack.filter(e => !items.includes(e));
    return next;
};
/** Among the dragons of the enclave. */
const amid = (states: typeof whole.states) =>
    states.filter(({ phase }) => phase.startsWith('shaman-') || phase === 'rock');

describe('watchtower from the states of a run', () => {
    // the plan reads these lines: an upgrade of the game that words them anew blinds it
    test('the journal lines are the script’s', () => {
        const text = plain(WORDS);
        const b = { ...fresh().bits, words: ['learning', 'Ig.', 'Ar.', 'Cur.', 'Nod.'], looking: true, kills: 6 };
        for (let stage = 1; stage < 12; stage++)
            for (const n of [0, 1, 2])
                for (const pack of [[], ['stolen_gold', 'ogretooth', 'dragon_bones']]) {
                    const w = { ...fresh(), pack, bits: { ...b, stage, og: n, grew: n, toban: n, market: n } };
                    for (const line of JOURNAL.flatMap(l => l(w.bits, w) || []))
                        for (const sentence of line.split(/(?<=\.) /)) expect(text).toContain(sentence);
                }
    });
    // the first state restarted is the plain run
    test('restarted', () => expect(stuck(w => [restarted(watchtower, w)])).toEqual([]), 60_000);
    // Three names are shared with the quest's own potions, where the plan has to tell them apart by id.
    test('restarted with a pack full of something else, at times of a name the quest uses', () => {
        const FULL_OF = ['bones', 'marrentillvial', 'rope', 'vial_empty', 'bat_bones', 'acne_potion', 'unlit_candle'];
        expect(
            stuck(w =>
                (w.bits.stage === 9 ? FULL_OF : [FULL_OF[at(w) % FULL_OF.length]!]).map(e =>
                    filledWith(watchtower, w, e),
                ),
            ),
        ).toEqual([]);
    }, 60_000);
    // 14 Swordfish kept at the bank stopped the quest for good (2026-12-25): the plan names that fish alone, the bank has both
    test('restarted with other food than the plan counts on: none, few of another fish, a pack full of either, one slot free', () => {
        expect(HUNGRY.size).toBeGreaterThan(20);
        expect(
            stuck(w => {
                if (!HUNGRY.has(at(w))) return [];
                const next = restarted(watchtower, w);
                const rest = next.pack.filter(e => e !== 'swordfish');
                const free = 28 - rest.length;
                const fish = (kind: string, n: number): W => ({
                    ...structuredClone(next),
                    pack: [...rest, ...Array<string>(Math.min(n, free)).fill(kind)],
                });
                return [
                    fish('swordfish', 0),
                    fish('swordfish', free),
                    fish('swordfish', free - 1),
                    fish('lobster', 2),
                    fish('lobster', free),
                ];
            }),
        ).toEqual([]);
    }, 60_000);
    test('dead, with nothing left', () => expect(stuck(w => [dead(watchtower, w)])).toEqual([]), 60_000);
    test(
        'each item lost',
        () => expect(stuck(w => (ENDS.get(at(w)) ?? []).map(item => without(w, item)))).toEqual([]),
        60_000,
    );
    test(
        'each item in the bank, and the whole pack',
        () =>
            expect(
                stuck(w => {
                    const ends = ENDS.get(at(w)) ?? [];
                    return ends.length ? [...ends.map(item => banked(w, [item])), banked(w, w.pack)] : [];
                }),
            ).toEqual([]),
        60_000,
    );
    test('a berry another player holds is put off until all else is done, and a third rope leads back to it', () => {
        const w = fresh();
        const { pickup } = generic;
        let tries = 0;
        const rival: PaperQuest<Bits> = {
            ...watchtower,
            acts: {
                ...watchtower.acts,
                berry: (x, p) => {
                    if (tries++ < 3) throw new Error('no Jangerberries came');
                    pickup!(x, p);
                },
            },
        };
        const { stuck: why, path } = play(rival, w);
        expect(why).toBeUndefined();
        const [once, again] = path.flatMap((n, i) => (n === 'berry' ? [i] : []));
        expect(path.slice(once, again)).toContain('explain');
        expect(tries).toBe(4);
    });
    test('a route that knows the bank from the start, which has no second one of what the quest took', () => {
        const once = ['Dragon bones', 'Gold bar', 'Death rune'];
        const packs = WORLDS.map(w => w.pack.map(shown));
        const short = WORLDS.map((_, i) =>
            once.filter(o => !packs[i]!.includes(o) && packs.slice(0, i).some(p => p.includes(o))),
        );
        expect(short.at(-1)).toEqual(once);
        expect(
            stuck(w => {
                const i = at(w);
                const turned = JSON.stringify(w.bits) !== JSON.stringify(WORLDS[i - 1]?.bits);
                return [...(turned ? [restarted(watchtower, w)] : []), dead(watchtower, w)].map(next => {
                    next.bits.sawBank = true;
                    next.bits.short = short[i]!;
                    return next;
                });
            }),
        ).toEqual([]);
    }, 60_000);
    test(
        'killed in the fight with Gorad and among the dragons',
        () =>
            expect(
                stuck((w, phase) => {
                    const foe = phase === 'gorad' ? 'Gorad' : enclave(w.at) ? 'Blue dragon' : '';
                    return foe ? [restarted(watchtower, { ...w, bits: { ...w.bits, foe } })] : [];
                }),
            ).toEqual([]),
        60_000,
    );
    // no dragon breathes fire on paper, so no sweep misses it
    test('the shield is worn among the dragons, in a plain run and after a death there', () => {
        const first = amid(whole.states)[0]!.world;
        for (const states of [whole.states, play(watchtower, dead(watchtower, first)).states]) {
            const there = amid(states);
            expect(there.length).toBeGreaterThan(5);
            for (const { phase, world: w } of there)
                expect([phase, w.worn.includes('antidragonbreathshield')]).toEqual([phase, true]);
        }
    });
    test('the shamans’ crystal in the bank is fetched there, and the robe left alone', () => {
        const w = without(whole.states.find(s => s.phase === 'crystals-ladder')!.world, CRYSTALS[2]!);
        w.bits.banked = [CRYSTALS[2]!];
        const { stuck: why, path } = play(watchtower, w);
        expect(why).toBeUndefined();
        expect(path).not.toContain('robe');
    });
    test('an empty robe sends the bot back to the shamans', () => {
        const w = without(whole.states.find(s => s.phase === 'crystals-ladder')!.world, CRYSTALS[2]!);
        w.bits.kills = 3;
        const journal = { ...watchtower, journal: () => watchtower.journal({ ...w, bits: { ...w.bits, kills: 6 } }) };
        const { stuck: why, path } = play(journal, w);
        expect(why).toBeUndefined();
        expect(path.some(n => n.startsWith('shaman-'))).toBe(true);
    });
});
