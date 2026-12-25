// Every state a run of Sheep Herder comes through, and from each: a restart, a death, each item lost, and the sheep or its
// bones gone. What the acts do is read off server/content/scripts/quests/quest_sheepherder.
import { describe, expect, test } from 'bun:test';
import plan, { wayFrom } from '../../plans/sheep-herder';
import { offContent } from './paper-content';
import {
    banksUpstairs,
    type Act,
    bankBy,
    dead,
    eachBanked,
    eachFood,
    eachLost,
    filledWith,
    keptThings,
    gain,
    hand,
    has,
    hear,
    need,
    type Paper,
    type PaperQuest,
    packFull,
    pay,
    play,
    restarted,
    start,
    stoppedUpstairs,
    stuckFrom,
    take,
    type Tile,
} from './paper-quest';

type Where = 'field' | 'pen' | 'dead' | 'burned';
interface Bits {
    stage: number;
    sheep: Record<number, Where>;
    /** Times yet that somebody else takes the sheep from the pen, or the bones time out. */
    gone: number;
}
type W = Paper<Bits>;

const SUIT = ['plague_jacket', 'plague_trousers'];
const BONES: Record<number, string> = { 1: 'sheepbonesa', 2: 'sheepbonesb', 3: 'sheepbonesc', 4: 'sheepbonesd' };
const NTH: Record<number, string> = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth' };
const HOMES: Record<number, Tile> = { 1: [2613, 3342], 2: [2622, 3367], 3: [2561, 3389], 4: [2611, 3391] };
/** Where a sheep over the gate stands. */
const JUMPED: Tile = [2596, 3362];
const FLOCK = [1, 2, 3, 4];
const penned = ([x, z]: Tile) => x >= 2595 && x <= 2609 && z >= 3351 && z <= 3364;
const inPen = (w: W) => {
    if (!penned(w.at)) throw new Error('outside the pen');
};
const all = (w: W, where: Where) => FLOCK.every(n => w.bits.sheep[n] === where);
const suited = (w: W) => {
    for (const i of SUIT) if (!w.worn.includes(i)) throw new Error('not without a full protective suit');
};
const wears =
    (...items: string[]): Act<Bits> =>
    w => {
        for (const i of items)
            if (!w.worn.includes(i)) {
                take(w, i);
                w.worn.push(i);
            }
    };
const each = (step: string, act: (w: W, n: number) => void) =>
    Object.fromEntries(FLOCK.map((n): [string, Act<Bits>] => [`${step}-${n}`, w => act(w, n)]));
/** The prod and the feed of an owner that died with them: neither is in the bank. */
const fromBank = bankBy<Bits>(asked => (asked === 'Coins' ? ['coins'] : []));

const quest: PaperQuest<Bits> = {
    plan,
    id: 'sheepherder',
    tab: b => (b.stage === 0 ? 'none' : b.stage === 3 ? 'done' : 'started'),
    journal: w =>
        all(w, 'burned')
            ? 'I should return to Councillor Halgrive to collect the reward he has promised me for my hard work.'
            : FLOCK.map(n =>
                  w.bits.sheep[n] === 'burned'
                      ? `I have killed the ${NTH[n]} sheep and incinerated its bones.`
                      : `I must find the ${NTH[n]} sheep and herd it to the pen.`,
              ).join(' '),
    npcs: w =>
        FLOCK.flatMap(n => {
            const where = w.bits.sheep[n]!;
            if (where === 'dead') return [];
            // burned, the kind still has its copies in the field
            const at = where === 'pen' ? JUMPED : HOMES[n]!;
            const near = Math.max(Math.abs(w.at[0] - at[0]), Math.abs(w.at[1] - at[1])) <= 14;
            return near ? [{ npc: `plaguesheep_${n}`, at }] : [];
        }),
    // 150 ticks in the pen are over by the time a new process is on its way
    logOut: w => {
        for (const n of FLOCK) if (['pen', 'dead'].includes(w.bits.sheep[n]!)) w.bits.sheep[n] = 'field';
    },
    way: (w, to) => {
        if (penned(to) && !penned(w.at)) throw new Error('the gate is no way for the walker');
    },
    acts: {
        'to-heal': w => void (w.at = [2655, 3283, 0]),
        kit: (w, p) => {
            const { withdraw } = p as { withdraw: { item: string }[] };
            fromBank(w, { ...p, withdraw: withdraw.filter(x => x.item === 'Coins') });
        },
        'halgrive-start': w => {
            hand(w, 'poisoned_feed');
            w.bits.stage = Math.max(1, w.bits.stage);
        },
        'halgrive-feed': w => hand(w, 'poisoned_feed'),
        'halgrive-end': w => {
            if (all(w, 'burned')) w.bits.stage = 3;
        },
        orbon: w => {
            pay(w, 100);
            hand(w, ...SUIT);
            w.bits.stage = 2;
        },
        suit: wears(...SUIT),
        wield: wears('cattleprod'),
        'gate-in': w => {
            suited(w);
            w.at = [2595, 3362, 0];
        },
        prod: w => {
            inPen(w);
            gain(w, 'cattleprod');
        },
        ...each('herd', (w, n) => {
            suited(w);
            if (!w.worn.includes('cattleprod')) throw new Error('an appropriate tool');
            if (has(w, BONES[n]!)) throw new Error("You've already got bones from a sheep like this.");
            w.at = [2594, 3365, 0];
            w.bits.sheep[n] = 'pen';
        }),
        ...each('feed', (w, n) => {
            inPen(w);
            need(w, 'poisoned_feed');
            if (w.bits.gone > 0) {
                w.bits.gone--;
                w.bits.sheep[n] = 'field';
                throw new Error('the sheep is gone');
            }
            w.bits.sheep[n] = 'dead';
        }),
        ...each('bones', (w, n) => {
            inPen(w);
            if (w.bits.sheep[n] !== 'dead') throw new Error('no Bones appeared');
            w.bits.sheep[n] = 'field';
            gain(w, BONES[n]!);
        }),
        ...each('burn', (w, n) => {
            inPen(w);
            take(w, BONES[n]!);
            w.bits.sheep[n] = 'burned';
            hear(w, 'The remains burn to dust.');
        }),
    },
};
const fresh = (o: Partial<Bits> = {}): W =>
    start(
        [2655, 3283, 0],
        { stage: 0, sheep: { 1: 'field', 2: 'field', 3: 'field', 4: 'field' }, gone: 0, ...o },
        ['cake', 'cake'],
        ['rune_scimitar'],
    );

describe('sheep-herder from every state of a run', () => {
    const plain = play(quest, fresh());
    const stuck = (of: Parameters<typeof stuckFrom<Bits>>[2]) => stuckFrom(quest, plain.states, of);
    test('the plain run ends the quest', () => expect(plain.stuck).toBeUndefined());
    test('each sheep is seen through before the next is fetched, the farthest first', () =>
        expect(plain.path.filter(p => /^(herd|burn)-/.test(p))).toEqual([
            'herd-3',
            'burn-3',
            'herd-4',
            'burn-4',
            'herd-2',
            'burn-2',
            'herd-1',
            'burn-1',
        ]));
    test('restarted', () => expect(stuck(w => [restarted(quest, w)])).toEqual([]));
    test('dead, with nothing left', () => expect(stuck(w => [dead(quest, w)])).toEqual([]));
    test('each item banked, and all of it', () =>
        expect(stuck(w => [...eachBanked(quest, w, /./), { ...restarted(quest, w), pack: [], bank: w.pack }])).toEqual(
            [],
        ));
    test('each item lost', () => expect(stuck(w => eachLost(quest, w, /^cake/))).toEqual([]));
    test(
        'every count of food, of one kind and of another',
        () => expect(stuck(w => eachFood(quest, w, 'cake', ['lobster', 'swordfish']))).toEqual([]),
        120_000,
    );
    test('restarted with a pack full of any one thing its keep lists name', () => {
        const things = [...keptThings(quest, plain.states), 'bones'];
        expect(stuck(w => things.map(i => filledWith(quest, w, i)))).toEqual([]);
    }, 120_000);
    test('restarted, stopped upstairs in a bank and dead, where every bank without an area is upstairs', () => {
        const upstairs = (w: (typeof plain.states)[number]['world']) => [
            restarted(quest, w),
            stoppedUpstairs(quest, w),
            dead(quest, w),
        ];
        expect(stuckFrom(banksUpstairs(quest), plain.states, upstairs)).toEqual([]);
    });
    test('restarted with a full pack', () => expect(stuck(w => [packFull(quest, w)])).toEqual([]));
    test('what it names is in the content', () => expect(offContent(quest, plain.states)).toEqual([]), 60_000);
    test('undressed', () =>
        expect(stuck(w => [{ ...restarted(quest, w), pack: [...w.pack, ...w.worn], worn: [] }])).toEqual([]));
    test('the penned sheep is somebody else’s kill, three times over', () =>
        expect(play(quest, fresh({ gone: 3 })).stuck).toBeUndefined());
});

describe('wayFrom', () => {
    const [A, B, C] = [
        { x: 10, z: 30 },
        { x: 30, z: 30 },
        { x: 30, z: 10 },
    ] as const;
    const s = { home: A, route: [B, C] as [typeof B, typeof C] };
    test('from home all of them', () => expect(wayFrom(s, A)).toEqual([B, C]));
    test('halfway along the last side only its end', () => expect(wayFrom(s, { x: 30, z: 20 })).toEqual([C]));
    test('beside it, straight onto it first', () =>
        expect(wayFrom(s, { x: 31, z: 20 })).toEqual([{ x: 30, z: 20 }, C]));
    test('at a corner the next one', () => expect(wayFrom(s, B)).toEqual([C]));
    test('strayed off the first side, onto it where it stands', () =>
        expect(wayFrom(s, { x: 14, z: 25 })).toEqual([{ x: 14, z: 30 }, B, C]));
});
