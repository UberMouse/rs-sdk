// Every state a run of Watchtower comes through, and from each: a restart, a death, and a restart in a fight; with a pack full
// of namesakes; and its odd cases. Its other starts: watchtower-lost.test.ts, watchtower-packs.test.ts.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { objInfo, packFile } from '../../lib/packs';
import plan from '../../plans/watchtower';
import { dead, play, restarted, take, type PaperQuest, viewAt } from './paper-quest';
import {
    type Bits,
    CRYSTALS,
    enclave,
    fresh,
    GEAR,
    generic,
    JOURNAL,
    MADE,
    plain,
    shown,
    stuck,
    type W,
    watchtower,
    whole,
    WORDS,
} from './watchtower-paper';

describe('watchtower from every state of a run', () => {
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
    test('the plain run ends the quest', () => expect(whole.stuck).toBeUndefined());
    test('restarted', () => expect(stuck(w => [restarted(watchtower, w)])).toEqual([]), 60_000);
    test(
        'restarted with a full pack',
        () =>
            expect(
                stuck(w => {
                    const next = restarted(watchtower, w);
                    while (next.pack.length < 28) next.pack.push('bones');
                    return [next];
                }),
            ).toEqual([]),
        60_000,
    );
    // Keep names are shared: 15 unfinished potions, 3 vials, 2 potions.
    test('restarted with a pack full of another item of a name the quest uses', () => {
        const names = new Set([...Object.values(GEAR), ...MADE].map(e => objInfo(e)!.name));
        const allObjs = readFileSync(packFile('obj'), 'utf8')
            .split('\n')
            .map(line => line.slice(line.indexOf('=') + 1).trim())
            .filter(e => e && !e.startsWith('cert_') && objInfo(e));
        const others = allObjs.filter(e => {
            const info = objInfo(e)!;
            // the fake coins are a trap on the ground of Zombie Queen, never held
            return (
                e !== 'fake_coins' &&
                names.has(info.name) &&
                !info.stackable &&
                ![...Object.values(GEAR), ...MADE].includes(e)
            );
        });
        expect(others.length).toBeGreaterThan(14);
        expect(
            stuck(w =>
                others.map(e => {
                    const next = restarted(watchtower, w);
                    while (next.pack.length < 28) next.pack.push(e);
                    return next;
                }),
            ),
        ).toEqual([]);
    }, 300_000);
    test('dead, with nothing left', () => expect(stuck(w => [dead(watchtower, w)])).toEqual([]), 60_000);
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
        const packs = whole.states.map(s => s.world.pack.map(shown));
        const short = new Map(
            whole.states.map((s, i) => [
                s.world.run.tick,
                once.filter(o => !packs[i]!.includes(o) && packs.slice(0, i).some(p => p.includes(o))),
            ]),
        );
        expect([...short.values()].at(-1)).toEqual(once);
        const knowing = (w: W, tick: number) => {
            w.bits.sawBank = true;
            w.bits.short = short.get(tick)!;
            return w;
        };
        expect(
            stuck(w => [knowing(restarted(watchtower, w), w.run.tick), knowing(dead(watchtower, w), w.run.tick)]),
        ).toEqual([]);
    }, 60_000);
    test('short of a second kit, all that is missing is named at once, with where it comes from', () => {
        const w = dead(watchtower, whole.states.find(s => s.phase === 'gate2-first')!.world);
        w.at = [2612, 3092, 0];
        w.bits.short = ['Candle', 'Gold bar', 'Dragonfire shield'];
        expect(plan.lacks!(viewAt(watchtower, w))).toEqual([]);
        w.bits.sawBank = true;
        // the stage is not known yet
        expect(plan.lacks!(viewAt(watchtower, w))).toEqual([]);
        w.run.journal = watchtower.journal(w);
        expect(plan.lacks!(viewAt(watchtower, w))).toEqual([
            'Gold bar (a gold ore smelted)',
            'Candle (3 gp, Candle Shop, Catherby)',
            'Dragonfire shield (Duke Horacio, Lumbridge)',
        ]);
    });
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
    test('the shamans’ crystal in the bank is fetched there, and the robe left alone', () => {
        const at = whole.states.find(s => s.phase === 'crystals-ladder')!.world;
        const w = restarted(watchtower, at);
        take(w, CRYSTALS[2]!);
        w.bits.banked = [CRYSTALS[2]!];
        const { stuck: why, path } = play(watchtower, w);
        expect(why).toBeUndefined();
        expect(path).not.toContain('robe');
    });
    test('the crystal lost for good comes out of the robe, with a slot free', () => {
        const w = restarted(watchtower, whole.states.find(s => s.phase === 'crystals-ladder')!.world);
        take(w, CRYSTALS[2]!);
        const { stuck: why, path } = play(watchtower, w);
        expect(why).toBeUndefined();
        expect(path.filter(n => n === 'robe')).toHaveLength(1);
        expect(path.indexOf('kit')).toBeLessThan(path.indexOf('robe'));
    });
    test('an empty robe sends the bot back to the shamans', () => {
        const w = restarted(watchtower, whole.states.find(s => s.phase === 'crystals-ladder')!.world);
        take(w, CRYSTALS[2]!);
        w.bits.kills = 3;
        const journal = { ...watchtower, journal: () => watchtower.journal({ ...w, bits: { ...w.bits, kills: 6 } }) };
        const { stuck: why, path } = play(journal, w);
        expect(why).toBeUndefined();
        expect(path.some(n => n.startsWith('shaman-'))).toBe(true);
    });
});
