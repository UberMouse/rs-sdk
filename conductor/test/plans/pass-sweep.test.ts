// Every state a run of the Underground Pass comes through, and from each: a restart, a death, and each quest item lost. At the end
// what a run on paper does not come to.
import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { inCavern } from '../../lib/pass-cavern';
import { PASS_SECTIONS, type PassSection, passSection } from '../../lib/pass-map';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/underground-pass';
import { endsIn } from '../../tasks/underground-pass';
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
    take,
} from './quest-world';

/** A column plays the quest on from every state of a run: seconds of work, and more on a busy machine. */
setDefaultTimeout(60_000);

const SPOTS: Partial<Record<PassSection, [number, number, number?]>> = {
    traps: [2454, 9681],
    boulder: [2396, 9605],
    ruins: [2387, 9605],
    temple: [2371, 9667],
    platforms: [2173, 4725, 1],
};
const sectionAt = (w: PaperWorld): PassSection | undefined => {
    const t = { x: w.at[0], z: w.at[1], level: w.at[2] ?? 0 };
    return inCavern(t) ? 'platforms' : passSection(t);
};
/** The tile itself, or one next to it where the spot is the well or a wall. */
const standBeside = ([x, z, level]: [number, number, number], to: PassSection): [number, number, number] => {
    for (const dx of [0, 1, -1])
        for (const dz of [0, -1, 1])
            if (to === 'platforms' || passSection({ x: x + dx, z: z + dz, level }) === to)
                return [x + dx, z + dz, level];
    throw new Error(`nowhere to stand by (${x}, ${z})`);
};
const FLAMES = ['horn', 'badge1', 'badge2', 'badge3'];
const ORB_BITS = ['orb1', 'orb2', 'orb3', 'orb4'];

/** What it takes to leave a section forward, and what comes of it; where it leads when that is not the next one. */
const LEAVES: Partial<Record<PassSection, (w: PaperWorld) => PassSection | void>> = {
    bridge: w => {
        need(w, 'willow_shortbow', 'bronze_arrow', 'tinderbox');
        w.stage = Math.max(w.stage, 2);
    },
    rope: w => take(w, 'rope'),
    traps: w => {
        if (!ORB_BITS.every(b => w.bits.has(b))) throw new Error('the orbs are not burnt');
        w.stage = Math.max(w.stage, 3);
    },
    cell: w => need(w, 'spade'),
    // upass_obstacles.rs2, upass_pipe6
    pipe: w => (w.stage >= 4 ? 'ruins' : undefined),
    boulder: () => {
        throw new Error('no way on past the boulder');
    },
    temple: w => {
        if (!FLAMES.every(b => w.bits.has(b))) throw new Error('the door is locked');
        w.stage = Math.max(w.stage, 5);
    },
};
/** The task `underground-pass`: section after section, forward only, until it is where the task's own `endsIn` has it end. */
const walk: Act = (w, params) => {
    const { to, spot } = params as { to: PassSection; spot?: { x: number; z: number; level: number } };
    let section = sectionAt(w);
    if (!section) throw new Error('outside the Pass');
    while (!endsIn(to, section)) {
        const next: PassSection | undefined = LEAVES[section]?.(w) ?? PASS_SECTIONS[PASS_SECTIONS.indexOf(section) + 1];
        if (!next) throw new Error(`no way on from ${section}`);
        section = next;
        // a walk that fails has still brought the bot there
        w.at = SPOTS[section] ?? w.at;
    }
    if (spot) w.at = standBeside([spot.x, spot.z, spot.level], to);
};
const badge =
    (n: number): Act =>
    w =>
        gain(w, `paladinbadge${n}`);
const orb =
    (n: number): Act =>
    (w, params) => {
        const { area } = params as { area: { x: number; z: number } };
        w.at = [area.x, area.z];
        gain(w, `caveorb${n}`);
    };
const drops =
    (item: string): Act =>
    w =>
        gain(w, item);
const gives =
    (item: string): Act =>
    w =>
        give(w, item);
const rub =
    (part: string, bit: string): Act =>
    w => {
        need(w, 'ibandoll');
        take(w, part);
        w.bits.add(bit);
    };
const nothing: Act = () => {};
const KIT = ['willow_shortbow', 'bronze_arrow:10', 'tinderbox', 'rope', 'spade', 'bucket_empty'];
const PARTS = ['shadow', 'ashes', 'dove', 'blood'];

const inDoll = (w: PaperWorld) => w.stage === 7 || w.stage === 8;

const pass: PaperQuest = {
    plan,
    id: 'upass',
    complete: 10,
    also: w => [
        ...(w.stage === 4 ? ['I must work my way deeper into these caverns.'] : []),
        ...(w.stage === 5
            ? [
                  "After 'feeding' crests and a horn to the well I was able to pass through the double doors that lead to a huge cavern. Maybe I should do a little exploration down here.",
              ]
            : []),
        ...(w.stage === 1 && w.bits.has('met')
            ? [
                  'I have met Koftik. He fears these caves, but he agreed to help. He said to meet him at the bridge inside the cave.',
              ]
            : []),
        ...(inDoll(w) && w.bits.has('ashes')
            ? [
                  "Having burned Iban's tomb, I was able to collect some of his ashes. I rubbed some of the ash into the doll.",
              ]
            : []),
        ...(inDoll(w) && w.bits.has('blood')
            ? [
                  'I killed the huge blood-drinking spider, Kalrag. As it died I managed to smear some of its fluids onto the doll.',
              ]
            : []),
        ...(inDoll(w) && w.bits.has('shadow')
            ? [
                  "Collecting Shadow was tough, but after defeating 3 demons I was able to open a chest. The doll now has Iban's shadow.",
              ]
            : []),
        ...(inDoll(w) && w.bits.has('dove')
            ? [
                  "After searching some cages I found some dove bones. Crushing these over the doll imbued it with Iban's conscience",
              ]
            : []),
        ...(inDoll(w)
            ? [
                  'After distracting the witch with her cat I was able to steal a doll and a book. The book may give some clues.',
              ]
            : []),
    ],
    acts: {
        'journal-fight': w => (w.run.read = { stage: w.stage, also: pass.also(w), age: 0 }),
        'journal-read': w => (w.run.read = { stage: w.stage, also: pass.also(w), age: 0 }),
        'journal-blood': w => (w.run.read = { stage: w.stage, also: pass.also(w), age: 0 }),
        'kit-room': bankBut,
        kit: w => {
            w.at = [2616, 3332];
            fetch(w, KIT, 19);
        },
        lathas: w => {
            w.at = [2578, 3293, 1];
            w.stage ||= 1;
        },
        koftik: w => {
            w.at = [2494, 9716];
            w.bits.add('met');
        },
        enter: w => (w.at = [2494, 9716]),
        walk,
        'to-temple': walk,
        'orb-4': orb(4),
        'orb-3': orb(3),
        'orb-2': orb(2),
        // upass_obstacles.rs2, upass_logtrap_trigger: the same words with no slot, the orb held and the orb burnt
        'flat-rock': w => {
            if (w.pack.length >= 28 || has(w, 'caveorb1') || w.bits.has('orb1'))
                w.run.heard.push('...and succeed, you hear it resetting after a few seconds.');
            else give(w, 'caveorb1');
        },
        burn: w => {
            for (const n of [1, 2, 3, 4])
                if (has(w, `caveorb${n}`)) {
                    take(w, `caveorb${n}`);
                    w.bits.add(`orb${n}`);
                }
        },
        railing: gives('caverailing'),
        boulder: w => {
            atStage(w, 3);
            need(w, 'caverailing');
            w.stage = 4;
            w.at = SPOTS.ruins!;
        },
        'skull-door': walk,
        'back-for-horn': w => (w.at = SPOTS.ruins!),
        horn: w => {
            atStage(w, 4);
            give(w, 'cave_unicorn_horn');
        },
        slot: dropped,
        'undress-room': dropped,
        'gift-room': dropped,
        'paladin-gift': w => {
            atStage(w, 4);
            if (!w.bits.has('gift')) gain(w, '2doseprayerrestore', 'meat_pie', 'meat_pie', 'stew', 'bread', 'bread');
            w.bits.add('gift');
        },
        'gift-spare': w => (w.pack = w.pack.filter(i => !['stew', 'bread', '2dose1attack'].includes(i))),
        'paladin-1': badge(1),
        'paladin-2': badge(2),
        'paladin-3': badge(3),
        offerings: w => {
            for (const [item, bit] of [
                ['cave_unicorn_horn', 'horn'],
                ['paladinbadge1', 'badge1'],
                ['paladinbadge2', 'badge2'],
                ['paladinbadge3', 'badge3'],
            ] as const) {
                take(w, item);
                w.bits.add(bit);
            }
        },
        nilhoof: w => {
            atStage(w, 5);
            w.stage = 6;
            give(w, 'meat_pie', 'meat_pie', 'meat_pizza');
        },
        brew: w => {
            take(w, 'bucket_empty');
            gain(w, 'upassdwarfbrew');
        },
        cat: w => giveIfRoom(w, 'cavewitchcat'),
        'cat-out': w => {
            take(w, 'cavewitchcat');
            w.bits.add('cat');
        },
        'witch-door': w => {
            if (!w.bits.has('cat')) throw new Error('the witch is not away');
            w.at = [2157, 4566, 1];
        },
        doll: w => {
            atStage(w, 6);
            w.stage = 7;
            give(w, 'ibandoll', 'old_journal', '3dose2attack', '3dosestatrestore');
        },
        'leave-witch': w => (w.at = [2158, 4567, 1]),
        'doll-again': w => {
            atStage(w, 7, 8);
            give(w, 'ibandoll');
        },
        holthion: drops('holthion_amulet'),
        doomion: drops('doomion_amulet'),
        othainian: drops('othainian_amulet'),
        shadow: w => {
            take(w, 'holthion_amulet', 'doomion_amulet', 'othainian_amulet');
            gain(w, 'ibansshadow');
        },
        'shadow-in': rub('ibansshadow', 'shadow'),
        pour: w => {
            take(w, 'upassdwarfbrew');
            gain(w, 'bucket_empty');
            w.bits.add('poured');
            w.run.heard.push('You pour the strong alcohol over the tomb.');
        },
        'burn-tomb': w => {
            need(w, 'tinderbox');
            if (!w.bits.has('poured')) throw new Error('nothing burns');
            give(w, 'ibans_ashes');
        },
        'ashes-in': rub('ibans_ashes', 'ashes'),
        kalrag: w => {
            need(w, 'ibandoll');
            w.bits.add('blood');
        },
        dove: gives('ibansdove'),
        'dove-in': rub('ibansdove', 'dove'),
        'make-room': dropped,
        disciple: w =>
            gain(w, ...['zamrobetop', 'zamrobebottom'].filter(r => !w.pack.includes(r) && !w.worn.includes(r))),
        undress: w => {
            // tasks/items.ts, preflight
            if (w.pack.length + w.worn.length > 28) throw new Error('no room for what is worn');
            w.pack.push(...w.worn);
            w.worn = [];
        },
        robes: w => {
            take(w, 'zamrobetop', 'zamrobebottom');
            w.worn = ['zamrobetop', 'zamrobebottom'];
        },
        'temple-door': w => {
            if (w.worn.length !== 2) throw new Error('only followers of Zamorak');
            w.at = [2142, 4647, 1];
            if (w.stage === 7 && has(w, 'ibandoll') && PARTS.every(part => w.bits.has(part))) w.stage = 8;
        },
        'temple-out': w => (w.at = [2145, 4647, 1]),
        altar: w => {
            if (!PARTS.every(p => w.bits.has(p))) throw new Error('the doll is not finished');
            take(w, 'ibandoll');
            w.stage = 9;
            w.at = [2482, 9607];
        },
        'thrown-out': nothing,
        'koftik-out': w => (w.at = [2494, 9716]),
        leave: w => (w.at = [2434, 3315]),
        'lathas-end': w => {
            atStage(w, 9);
            w.stage = 10;
        },
    },
};
const start = (pack: string[] = []): PaperWorld => ({
    at: [2616, 3332],
    stage: 0,
    bits: new Set(),
    pack,
    worn: ['rune_scimitar', 'rune_platebody', 'rune_full_helm', 'rune_platelegs'],
    run: newRun(),
});
/**
 * What the quest itself gives, and may be missing. Not the kit, nor the brew made in its bucket: nothing in the Pass gives a
 * new one, and nothing but a death takes them.
 */
const QUEST_ITEMS =
    /^(caveorb|caverailing|cave_unicorn|paladinbadge|ibandoll|ibans|holthion|doomion|othainian|cavewitchcat|zamrobe)/;

const { states } = plainRun(pass, start());
const stuck = (of: (w: PaperWorld) => PaperWorld[]) => stuckFrom(pass, states, of);

const lobsters = (w: PaperWorld, n: number): PaperWorld => {
    const next = restarted(w);
    const rest = next.pack.filter(i => i !== 'swordfish');
    next.pack = [...rest, ...Array.from({ length: Math.min(n, 28 - rest.length) }, () => 'lobster')];
    return next;
};

describe('underground-pass: from every state of a run', () => {
    // the first state restarted is the plain run
    test('restarted', () => expect(stuck(w => [restarted(w)])).toEqual([]));
    test('Sir Jerro is asked for his gift: Legends’ Quest wants the Prayer potion', () =>
        expect(states.map(s => s.phase)).toContain('paladin-gift'));
    test('restarted with a pack full of food at the start', () =>
        expect(play(pass, start(Array.from({ length: 28 }, () => 'shark'))).stuck).toBeUndefined());
    test('restarted under attack', () => expect(stuck(w => [attacked(w)])).toEqual([]));
    test('restarted with every slot taken', () => expect(stuck(w => [filled(restarted(w))])).toEqual([]));
    // what a route leaves in the pack, and little food: 'undress' needs a slot for every piece worn
    test("restarted at Iban's doors with a pack full of other things", () => {
        const others = ['coins:500', 'needle', 'thread:100', 'mindrune:100', 'bodyrune:100', 'cosmicrune:100'];
        const laden = (w: PaperWorld): PaperWorld[] => {
            if (w.stage < 7 || w.stage > 8 || !has(w, 'ibandoll') || !PARTS.every(p => w.bits.has(p))) return [];
            const next = restarted(w);
            next.pack = next.pack.filter(i => i !== 'swordfish');
            next.pack.push(...others, ...Array.from({ length: 6 }, () => 'swordfish'));
            while (next.pack.length < 28) next.pack.push('naturerune:9');
            return [next];
        };
        expect(states.flatMap(s => laden(s.world)).length).toBeGreaterThan(3);
        expect(stuck(laden)).toEqual([]);
    });
    test('restarted with no food, a little of another fish, or a pack full of it', () => {
        expect(stuck(w => [0, 2, 28].map(n => lobsters(w, n)))).toEqual([]);
    });
    test('dead', () => expect(stuck(w => [dead(w)])).toEqual([]));
    test('each quest item lost', () => expect(stuckLosing(pass, states, QUEST_ITEMS)).toEqual([]));
});

const fish = (n: number) => Array.from({ length: n }, () => 'swordfish');
/** What `undress-room` drops there. */
const undressRoom = (c: QuestCase) => {
    const step = plan.phases.find(p => p.name === 'undress-room')!;
    const { drop } = (step.params as (v: PlanView) => { drop: { item: string; count: number }[] })(
        questView('upass', 10)(c),
    );
    return drop.map(d => `${d.item} ${d.count}`);
};

describe('underground-pass: what the run on paper does not come to', () => {
    const next = questNext(plan, 'upass', 10);
    const DOORS: Spot = [2145, 4647, 1];
    /** The journal's own words of the doll, and of Kalrag's blood on it. */
    const DOLL =
        'After distracting the witch with her cat I was able to steal a doll and a book. The book may give some clues.';
    const BLOOD =
        'I killed the huge blood-drinking spider, Kalrag. As it died I managed to smear some of its fluids onto the doll.';

    // the sweep comes through without asking the door, with a second horn and three more badges
    test('a restart after the offerings asks the skull door, and goes back for a horn when it is shut', () => {
        const c = { stage: 4, pack: [...KIT, ...fish(8)] };
        const asked = { ...c, tried: ['skull-door'] };
        expect(next({ ...c, at: [2375, 9716] })).toBe('skull-door');
        expect(next({ ...asked, at: [2375, 9716] })).toBe('walk');
        expect(next({ ...asked, at: [2371, 9667] })).toBe('back-for-horn');
        expect(next({ ...asked, at: [2376, 9608] })).toBe('horn');
    });

    // on paper the king is reached from anywhere
    test('Iban dead: out of his cave with Koftik, then to the king', () => {
        expect(next({ at: [2482, 9607], stage: 9 })).toBe('koftik-out');
        // restarted in Iban's last words: the journal was read before the fall
        expect(next({ at: [2482, 9607], stage: 9, read: { stage: 8, also: [], age: 0 } })).toBe('koftik-out');
        expect(next({ at: [2494, 9716], stage: 9 })).toBe('leave');
        expect(next({ at: [2434, 3315], stage: 9 })).toBe('lathas-end');
    });

    test('stripped by a death: the bank first, and never in with bare hands', () => {
        const pack = [...KIT, ...fish(8)];
        const stripped = { at: [2434, 3315], stage: 0, pack, done: ['lathas'], stripped: true } as const;
        expect(next(stripped)).toBe('gear');
        // before the kit, which fills the pack
        expect(next({ ...stripped, pack: [] })).toBe('gear');
        expect(next({ ...stripped, spare: 0 })).toBeUndefined();
    });

    // Another player may deal the spider the most damage, so only the journal tells whose the blood is.
    test("Kalrag's blood is taken for given until the journal can be read out of the spiders' reach", () => {
        const c = { stage: 7, also: [DOLL], pack: [...KIT, 'ibandoll'], done: ['shadow-in', 'ashes-in', 'kalrag'] };
        expect(next({ ...c, at: [2315, 9805] })).toBe('journal-blood');
        expect(next({ ...c, at: [2355, 9907] })).toBe('walk');
    });

    test('at the doors: eaten up before undressing, and room made of tools and fish, never of what a route carries', () => {
        const worn = ['rune_full_helm', 'rune_scimitar', 'rune_platebody', 'rune_platelegs'];
        const tools = ['willow_shortbow', 'bronze_arrow:9', 'tinderbox', 'spade', 'bucket_empty'];
        const route = ['coins:500', 'needle', 'thread:100', 'mindrune:100', 'bodyrune:100', 'cosmicrune:100'];
        const more = ['firerune:100', 'earthrune:100', 'naturerune:100', 'chaosrune:100', 'deathrune:100'];
        const robes = ['ibandoll', 'zamrobetop', 'zamrobebottom'];
        const c: QuestCase = {
            at: DOORS,
            stage: 7,
            also: [BLOOD],
            done: ['shadow-in', 'ashes-in', 'kalrag', 'dove-in', 'journal-blood'],
            worn,
            pack: [...tools, ...route, ...more, '4doseantipoison', ...robes, ...fish(6)],
        };
        expect(next(c)).toBe('undress-room');
        expect(undressRoom(c)).toEqual(['^Bucket$ 1', '^Tinderbox$ 1']);
        // more worn than the tools make room for: the last fish go too
        const ring = [...worn, 'amulet_of_strength', 'leather_boots', 'leather_gloves', 'red_cape'];
        expect(undressRoom({ ...c, worn: ring }).at(-1)).toBe('^Swordfish$ 1');
        const fishy = { ...c, pack: [...tools, ...robes, ...fish(20)] };
        expect(undressRoom(fishy)).toEqual(['^Swordfish$ 4']);
        expect(next({ ...fishy, hp: 45 })).toBe('before-iban');
        expect(next({ ...fishy, worn: worn.slice(2), pack: fishy.pack.slice(0, 26) })).toBe('undress');
    });
});
