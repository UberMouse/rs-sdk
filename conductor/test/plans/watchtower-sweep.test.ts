// Every state a run of Watchtower comes through, and from each: a restart, a death, each item lost, and a restart in a fight.
// The world is the game's, not the plan's: names, options and spawns out of server/content's configs and maps, the landing
// places out of quest_itwatchtower.rs2, the ground walked on the collision map, and what each act does off the quest's
// scripts. An inv_add with no room gives nothing and says nothing, as there.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { first, readConfigs } from '../../../wiki/world/sources/configs';
import { readAllMapSquares } from '../../../wiki/world/sources/maps';
import { REPO_ROOT } from '../../lib/env';
import { configId, configName, objInfo, packFile } from '../../lib/packs';
import { planWay } from '../../lib/walk-graph';
import plan from '../../plans/watchtower';
import {
    count,
    dead,
    eachLost,
    has,
    hear,
    need,
    type Paper,
    type PaperQuest,
    play,
    restarted,
    start,
    stuckFrom,
    take,
    type Tile,
    viewAt,
} from './paper-quest';

// ---- the content ----
const CONTENT = join(REPO_ROOT, 'server/content/scripts/quests/quest_itwatchtower/scripts');
const script = (f: string) => readFileSync(join(CONTENT, `${f}.rs2`), 'utf8');
const WORDS = ['quest_itwatchtower', 'og', 'grew', 'toban', 'gorad', 'watchtower_wizard', 'ogre_guard', 'city_guard']
    .concat(['skavid', 'enclave_guard', 'ogre_shaman', 'itwatchtower_journal'])
    .map(script)
    .join('\n')
    .replaceAll('|', ' ');
const near = (a: Tile, b: Tile) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
const inArea = ({ tile: t }: { tile: { x: number; z: number } }) => t.x >= 2490 && t.x <= 2625;
const south = ({ tile: t }: { tile: { z: number } }) => (t.z > 2980 && t.z < 3180) || (t.z > 9400 && t.z < 9480);
interface Placed {
    config: string;
    name: string;
    ops: string[];
    at: Tile;
}
const MAPS = readAllMapSquares();
const placed = (
    kind: 'loc' | 'npc',
    list: { id: number; tile: { x: number; z: number; level: number } }[],
): Placed[] => {
    const configs = readConfigs(kind);
    return list
        .filter(p => inArea(p) && south(p))
        .map(p => {
            const config = configName(kind, p.id)!;
            const c = configs.get(config);
            const ops = [1, 2, 3, 4, 5].flatMap(n => first(c, `op${n}`) ?? []);
            return { config, name: first(c, 'name') ?? '', ops, at: [p.tile.x, p.tile.z, p.tile.level] as const };
        });
};
const LOCS = placed('loc', MAPS.locs);
const NPCS = placed('npc', MAPS.npcs);
const SPAWNS = MAPS.objs.filter(o => inArea(o) && south(o));
/** The one that the act means: by name and option, the nearest to where the bot stands. */
const nearest = (list: Placed[], name: string, at: Tile, option?: string, tile?: { x: number; z: number }) => {
    const [n, o] = [new RegExp(name, 'i'), new RegExp(option ?? '.', 'i')];
    const found = list
        // a bridge's loc is a level up in the map
        .filter(p => n.test(p.name) && Math.abs((p.at[2] ?? 0) - (at[2] ?? 0)) <= (list === LOCS ? 1 : 0))
        .filter(p => (!option || p.ops.some(x => o.test(x))) && near(p.at, at) <= 14)
        .filter(p => !tile || (p.at[0] === tile.x && p.at[1] === tile.z))
        .toSorted((a, b) => near(a.at, at) - near(b.at, at))[0];
    if (!found) throw new Error(`no ${name} with ${option} in sight of ${at.join(',')}`);
    return found.config;
};
const coord = (c: string): Tile => {
    const [level, mx, mz, x, z] = c.split('_').map(Number) as [number, number, number, number, number];
    return [mx * 64 + x, mz * 64 + z, level];
};
/** Where a trigger's p_teleport lands: the `nth` of them. */
const landing = (trigger: string, nth = 0): Tile => {
    const body = script('quest_itwatchtower').split(`[oploc1,${trigger}]`)[1]!.split('\n[')[0]!;
    return coord([...body.matchAll(/p_teleport\((\d+_\d+_\d+_\d+_\d+)\)/g)][nth]![1]!);
};
const constant = (name: string): Tile =>
    coord(
        new RegExp(`\\^${name} = (\\S+)`).exec(
            readFileSync(join(CONTENT, '../configs/quest_itwatchtower.constant'), 'utf8'),
        )![1]!,
    );
const [HILL, HILL_LOWER] = [constant('gutanoth_hill'), constant('gutanoth_hill_lower')];
/** `inv_add`: with no room there is nothing, and not a word of it. */
const add = (w: W, ...list: string[]) => {
    for (const i of list) if (w.pack.length < 28) w.pack.push(i);
};
/** A page of dialog, which has to be the scripts' own. */
const page = (w: W, text: string) => {
    if (!WORDS.includes(text)) throw new Error(`no script says "${text}"`);
    hear(w, text);
};
/** The option of a dialog that the act's choices take. */
const choose = (choices: unknown, options: string[]): number => {
    for (const c of (choices ?? []) as (string | { maybe: string })[]) {
        const i = options.findIndex(o => new RegExp(typeof c === 'string' ? c : c.maybe, 'i').test(o));
        if (i >= 0) return i;
    }
    throw new Error(`no choice for ${options.join(' / ')}`);
};

// ---- the quest ----
interface Bits {
    stage: number;
    og: number;
    grew: number;
    toban: number;
    /** The relic parts the wizard has. */
    wizard: string[];
    looking: boolean;
    market: number;
    gold: number;
    words: string[];
    kills: number;
    /** What fights the bot. */
    foe: string;
    /** The mad skavid waits for an answer. */
    asked: string;
    banked: string[];
    /** Kit the bank has none of. */
    short: string[];
    sawBank: boolean;
    praying: string[];
}
type W = Paper<Bits>;
type Act = (w: W, p: Params) => void;
// eslint-disable-next-line typescript/no-explicit-any
type Params = Record<string, any>;

const PARTS = ['relicpart1', 'relicpart2', 'relicpart3'];
const CRYSTALS = [1, 2, 3, 4].map(n => `powering_crystal${n}`);
const allCrystals = (w: W) => CRYSTALS.every(c => has(w, c));
const enclave = ([x, z]: Tile) => x >= 2560 && z > 9400;
const to = (w: W, at: Tile) => {
    w.at = at;
    w.bits.foe = '';
};
const WORD: Record<string, [word: string, page: string]> = {
    skavidtalker1: ['Ig.', 'Bidith ig!'],
    skavidtalker2: ['Ar.', 'Ar cur!'],
    skavidtalker3: ['Cur.', 'cur tanath!'],
    skavidtalker4: ['Nod.', 'Gor nod!'],
};
const enchant = (w: W) => {
    take(w, 'ogre_potion');
    add(w, 'magic_ogre_potion');
    w.bits.stage = 10;
};
const lostAgain = (w: W, p: Params, item: string, options: string[]) => {
    if (choose(p.choices, options) === 1 && !has(w, item)) add(w, item);
};
const gate1 = (w: W) => {
    const b = w.bits;
    if (b.gold === 2) page(w, 'I know you, creature; you may pass.');
    else if (b.gold === 1 && has(w, 'gold_bar')) {
        take(w, 'gold_bar');
        b.gold = 2;
        page(w, "It's brought it! On your way.");
        to(w, [2549, 3027, 0]);
    } else {
        if (b.gold === 0) page(w, 'Bring me a bar of pure gold and I will let you pass.');
        b.gold = 1;
        to(w, HILL);
    }
};
const gate2 = (w: W) => {
    const b = w.bits;
    if (b.stage >= 4) page(w, "It's the small creature; you may pass.");
    else if (b.looking && has(w, 'ogrerelic')) {
        b.stage = 4;
        page(w, "Welcome to Gu'Tanoth, friend of the ogres.");
        to(w, [2503, 3062, 0]);
    } else {
        b.looking = true;
        to(w, HILL);
    }
};
const battlement = (w: W, p: Params) => {
    const b = w.bits;
    if (b.market === 2) page(w, 'This time we will let it go.');
    else if (b.market === 1) {
        if (!has(w, 'rockcake')) return to(w, HILL_LOWER);
        take(w, 'rockcake');
        b.market = 2;
        page(w, 'Okay, we will let it through.');
        to(w, [2508, 3012, 0]);
    } else {
        choose(p.choices, ['But I am a friend to ogres...']);
        b.market = 1;
        page(w, 'Get us something from the market.');
    }
};
const TALK: Record<string, Act> = {
    watchtower_wizard: (w, p) => {
        const b = w.bits;
        if (b.stage === 0) {
            choose(p.choices, ["What's the matter?"]);
            b.stage = 1;
        } else if (b.stage === 1 && has(w, 'fingernails')) {
            choose(p.choices, ['So what do I do?']);
            b.stage = 2;
        } else if (b.stage === 2)
            choose(p.choices, ['I am having difficulty with the tribes.', 'I have everything under control.']);
        else if (b.stage === 3) {
            const said = choose(p.choices, [
                'I have lost the relic you gave me.',
                'I will find my way in, no problem.',
            ]);
            if (said === 0 && !has(w, 'ogrerelic')) add(w, 'ogrerelic');
        } else if (b.stage === 8) b.stage = 9;
        else if (b.stage === 9 && has(w, 'ogre_potion')) enchant(w);
        else if (b.stage === 10 && b.kills === 6 && allCrystals(w)) b.stage = 11;
        else if (b.stage === 10 && has(w, 'ogre_potion'))
            throw new Error('he enchants another only when the potion is used on him');
    },
    og: (w, p) => {
        const b = w.bits;
        if (b.stage !== 2) throw new Error("He's busy; try him another time.");
        if (b.og === 2) lostAgain(w, p, 'relicpart1', ['any other tasks', 'I have lost the relic part you gave me.']);
        else if (b.og === 1 && has(w, 'stolen_gold')) {
            take(w, 'stolen_gold');
            add(w, 'relicpart1');
            b.og = 2;
        } else if (b.og === 1) {
            if (choose(p.choices, ['I have your gold.', 'I have lost the key!']) && !has(w, 'toban_key'))
                add(w, 'toban_key');
        } else {
            choose(p.choices, ['I seek entrance to the city of ogres.']);
            b.og = 1;
            add(w, 'toban_key');
        }
    },
    grew: (w, p) => {
        const b = w.bits;
        if (b.grew === 2) {
            const relic = b.wizard.includes('relicpart2') ? [] : ["I've lost the relic part you gave me."];
            const options = ['Can I do anything else for you?', ...relic, "I've lost the crystal you gave me."];
            const said = options[choose(p.choices, options)]!;
            const item = said.includes('relic') ? 'relicpart2' : said.includes('crystal') ? CRYSTALS[0]! : undefined;
            if (item && !has(w, item)) add(w, item);
        } else if (b.grew === 1) {
            if (!has(w, 'ogretooth')) return;
            take(w, 'ogretooth');
            b.grew = 2;
            add(w, 'relicpart2', CRYSTALS[0]!);
        } else {
            if (b.stage < 2) throw new Error('The ogre has nothing to say to you at the moment.');
            choose(p.choices, ["Don't eat me; I can help you."]);
            b.grew = 1;
        }
    },
    toban: (w, p) => {
        const b = w.bits;
        if (b.stage !== 2) throw new Error('He is busy at the moment.');
        if (b.toban === 2) lostAgain(w, p, 'relicpart3', ['another task', "I can't find the relic part you gave me."]);
        else if (b.toban === 1) {
            if (!has(w, 'dragon_bones')) return;
            take(w, 'dragon_bones');
            add(w, 'relicpart3');
            b.toban = 2;
        } else {
            choose(p.choices, ['I seek entrance to the city of ogres.']);
            choose(p.choices, ['I could do something for you...']);
            b.toban = 1;
        }
    },
    ogre_guard1: gate1,
    ogre_guard2: gate2,
    ogre_guard3: battlement,
    city_guard: (w, p) => {
        if (w.bits.stage < 6) throw new Error('that starts his riddle');
        lostAgain(w, p, 'skavidmap', ['any other riddles', 'I have lost the map you gave me.']);
    },
    scared_skavid: (w, p) => {
        choose(p.choices, ["I don't believe you", "Okay, okay, I'm not going to hurt you."]);
        w.bits.words = [...new Set([...w.bits.words, 'learning'])];
        page(w, 'Let me tells you the most common skavid words...');
    },
    mad_skavid: (w, p) => {
        const b = w.bits;
        if (b.asked) {
            const right = { 'Ar cur...': 'Gor.', 'Bidith ig...': 'Cur.', 'Cur tanath...': 'Bidith.' }[b.asked]!;
            b.asked = '';
            if (!new RegExp(p.choices[0]).test(right)) return;
            page(w, 'So you speak a little skavid eh?');
            add(w, CRYSTALS[1]!);
            b.stage = 7;
        } else if (b.stage >= 7) {
            if (choose(p.choices, ["But I've lost it!"]) !== 0) return;
            // not a word when it lies in the bank
            if (!has(w, CRYSTALS[1]!) && !b.banked.includes(CRYSTALS[1]!)) add(w, CRYSTALS[1]!);
        } else {
            if (b.words.length < 5) throw new Error('You cannot communicate with the skavid.');
            b.asked = ['Ar cur...', 'Bidith ig...', 'Cur tanath...'][w.run.tick % 3]!;
            page(w, b.asked);
        }
    },
    ...Object.fromEntries(
        Object.entries(WORD).map(([npc, [word, says]]): [string, Act] => [
            npc,
            (w, p) => {
                if (!w.bits.words.includes('learning')) throw new Error("You don't know any skavid words yet!");
                choose(p.choices, [word]);
                w.bits.words = [...new Set([...w.bits.words, word])];
                page(w, says);
            },
        ]),
    ),
};
const cave =
    (n: number): Act =>
    w => {
        const map = has(w, 'skavidmap');
        if (map && !has(w, 'lit_candle')) throw new Error('dark in there');
        to(w, landing(`skavid_cave${n}`, map ? 1 : 0));
    };
const gate =
    (paid: (w: W) => boolean, guard: Act, sides: [Tile, Tile]): Act =>
    (w, p) => {
        if (!paid(w)) return guard(w, p);
        to(w, near(w.at, sides[0]) <= near(w.at, sides[1]) ? sides[1] : sides[0]);
    };
const G1: [Tile, Tile] = [
    [2549, 3029, 0],
    [2549, 3027, 0],
];
const G2: [Tile, Tile] = [
    [2505, 3062, 0],
    [2503, 3062, 0],
];
const paid1 = (w: W) => w.bits.gold === 2;
const paid2 = (w: W) => w.bits.stage >= 4;
const LOC: Record<string, Act> = {
    loc_2299: w => to(w, [2548, 3117, 1]),
    towerladder: w => {
        if (w.bits.stage === 0) throw new Error("You can't go up there. That's private that is.");
        to(w, [2544, 3112, 1]);
    },
    watchladderup: w => to(w, [2549, 3112, 2]),
    watchladderdown: w => to(w, [2549, 3112, 1]),
    laddertop: w => to(w, [2544, 3112, 0]),
    watchtowerbushnail: w => {
        if (w.bits.stage === 1 && !has(w, 'fingernails')) add(w, 'fingernails');
    },
    watchleverup: w => {
        if (w.bits.stage !== 11 || !allCrystals(w)) throw new Error('It had no effect.');
        w.bits.stage = 13;
    },
    tobancave: w => to(w, landing('tobancave')),
    tobanladderdown: w => to(w, landing('tobanladderdown')),
    tobanchest: w => {
        if (!has(w, 'toban_key')) throw new Error('The chest is locked.');
        take(w, 'toban_key');
        if (!has(w, 'stolen_gold')) add(w, 'stolen_gold');
    },
    tree_ropeswing4_norope: w => {
        take(w, 'rope');
        to(w, [2505, 3087, 0]);
    },
    tree_ropeswing3: w => to(w, [2511, 3096, 0]),
    ogreguardgate1: gate(paid1, gate1, G1),
    ogreguardgate1right: gate(paid1, gate1, G1),
    ogreguardgate2: gate(paid2, gate2, G2),
    ogreguardgate2right: gate(paid2, gate2, G2),
    rockcounter_withcakes: w => {
        // ogre_trader2 at (2506,3020-3021) sees every tile south of the counter within 3 of him
        if (w.at[1] < 3024) throw new Error('Grr! Get your hands off those cakes!');
        if (w.pack.length === 28) throw new Error("You don't have enough inventory space to take a rockcake.");
        add(w, 'rockcake');
    },
    ganothbattlement: (w, p) => {
        if (w.bits.market < 2) return battlement(w, p);
        to(w, w.at[0] > 2507 ? [2506, 3012, 0] : [2508, 3012, 0]);
    },
    tanothjump1: (w, p) => {
        choose(p.choices, ["Okay, I'll pay it."]);
        const left = count(w, 'coins') - 20;
        if (left < 0) throw new Error('And where is your money?');
        take(w, 'coins');
        if (left) w.pack.push(`coins:${left}`);
        to(w, landing('tanothjump1'));
    },
    tanothjump2: w => to(w, landing('tanothjump2')),
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [`skavid_cave${n}`, cave(n)])),
    ...Object.fromEntries(
        [1, 2, 3, 4, 5, 6].map((n): [string, Act] => [`cave${n}exit`, w => to(w, landing(`cave${n}exit`))]),
    ),
    enclavecave: w => to(w, landing('enclavecave')),
    rock_of_dalgroth: w => {
        if (w.bits.kills < 6) throw new Error("I can't touch it...");
        if (has(w, CRYSTALS[3]!)) throw new Error('I already have this crystal');
        if (w.bits.banked.includes(CRYSTALS[3]!)) return hear(w, 'I already have this crystal in the bank.');
        if (!w.pack.concat(w.worn).includes('rune_pickaxe')) throw new Error('You do not have a pickaxe');
        add(w, CRYSTALS[3]!);
    },
};
const USE: Record<string, Act> = {
    toban: (w, p) => {
        if (w.bits.toban !== 1) throw new Error('nothing interesting happens');
        TALK.toban!(w, p);
    },
    watchtower_wizard: (w, p) => {
        const on = p.use.item;
        // what is not in the pack cannot be used on him
        if (typeof on === 'object') need(w, configName('obj', on.id)!);
        const part = typeof on === 'string' && PARTS.find(x => new RegExp(on, 'i').test(objInfo(x)!.name) && has(w, x));
        if (!part) {
            if (has(w, 'ogre_potion')) enchant(w);
            return;
        }
        if (w.bits.wizard.includes(part)) return;
        take(w, part);
        w.bits.wizard = [...w.bits.wizard, part].toSorted();
        if (w.bits.wizard.length < 3) return;
        w.bits.stage = 3;
        add(w, 'ogrerelic');
    },
    city_guard: w => {
        if (w.bits.stage > 5) throw new Error('The guard is not listening to you.');
        take(w, 'deathrune');
        add(w, 'skavidmap');
        w.bits.stage = 6;
    },
    enclave_guard: w => {
        if (w.bits.stage < 7) throw new Error('I had better deal with those skavids first');
        take(w, 'nightshade');
        if (w.bits.stage === 7) w.bits.stage = 8;
        to(w, coord('0_40_147_28_2'));
    },
    ogre_shaman: w => {
        if (!has(w, 'magic_ogre_potion')) throw new Error('no potion');
        if (w.bits.kills === 6) return;
        w.bits.kills++;
        if (w.bits.kills < 6) return;
        take(w, 'magic_ogre_potion');
        add(w, 'vial_empty', CRYSTALS[2]!);
        hear(w, 'You snatch it up quickly.');
    },
};
/** What the quest gives or makes. */
const MADE = [
    ...PARTS,
    ...CRYSTALS,
    'guamvial',
    'jangervial',
    'guamjangervial',
    'ogre_potion',
    'stolen_gold',
    'ogrerelic',
];
const MIX: Record<string, [from: string[], to: string]> = {
    light: [['unlit_candle'], 'lit_candle'],
    grind: [['bat_bones'], 'ground_bat_bones'],
    steep: [['guam_leaf', 'vial_water'], 'guamvial'],
    'berry-mix': [['jangerberries', 'guamvial'], 'guamjangervial'],
    'bones-mix': [['ground_bat_bones', 'guamjangervial'], 'ogre_potion'],
};
const GEAR: Record<string, string> = {
    Coins: 'coins',
    Rope: 'rope',
    'Dragon bones': 'dragon_bones',
    'Gold bar': 'gold_bar',
    'Death rune': 'deathrune',
    Candle: 'unlit_candle',
    Tinderbox: 'tinderbox',
    'Vial of water': 'vial_water',
    'Guam leaf': 'guam_leaf',
    'Bat bones': 'bat_bones',
    'Pestle and mortar': 'pestle_and_mortar',
    'Dragonfire shield': 'antidragonbreathshield',
    Swordfish: 'swordfish',
};
const shown = (entry: string) => objInfo(entry.split(':')[0]!)!.name;
/** What the bank holds of an item, by name: the kit without end, less what a death's second kit is short of. */
const inBank = (w: W, item: string) =>
    w.bits.banked.filter(e => shown(e) === item).length + (GEAR[item] && !w.bits.short.includes(item) ? 100 : 0);
const kept = (entry: string, keep: unknown[]) =>
    keep.some(k =>
        typeof k === 'string'
            ? k === shown(entry)
            : /rune_pickaxe|rune_scimitar/.test(entry) && !/^\w+_ess/.test(entry),
    );
const bank: Act = (w, p) => {
    w.bits.sawBank = true;
    if (p.depositAllExcept) {
        const out = w.pack.filter(e => !kept(e, p.depositAllExcept as unknown[]));
        w.bits.banked = [...w.bits.banked, ...out];
        w.pack = w.pack.filter(e => !out.includes(e));
    }
    for (const ask of (p.withdraw ?? []) as Params[]) {
        // by name, over every row that has it
        const asked = (e: string) =>
            shown(e) === ask.item && (!ask.ids || ask.ids.includes(configId('obj', e.split(':')[0]!)));
        const has0 = ask.fillTo ? w.pack.filter(asked).length : 0;
        let got = has0;
        for (let i = has0; i < (ask.count ?? 1); i++) {
            const at = w.bits.banked.findIndex(asked);
            if (at < 0) break;
            add(w, ...w.bits.banked.splice(at, 1));
            got++;
        }
        if (got >= (ask.count ?? 1)) continue;
        const obj = ask.item ? GEAR[ask.item as string] : ask.best === 'pickaxe' ? 'rune_pickaxe' : 'rune_scimitar';
        if (!obj || !inBank(w, ask.item ?? 'Swordfish')) {
            if (ask.upTo || (ask.item && has(w, obj ?? ''))) continue;
            throw new Error(`the bank has no ${ask.item}`);
        }
        const [n, held] = [ask.count ?? 1, count(w, obj)];
        if (objInfo(obj)!.stackable) {
            if (held) take(w, obj);
            add(w, `${obj}:${Math.max(held, n)}`);
        } else for (let i = ask.fillTo ? held : 0; i < n; i++) add(w, obj);
    }
};
const generic: Record<string, Act> = {
    bank: (w, p) => {
        w.at = [2612, 3092, 0];
        bank(w, p);
    },
    interact: (w, p) => {
        if (w.bits.foe && !p.escape) throw new Error(`in combat with ${w.bits.foe}`);
        if (p.target === 'item') {
            if (w.bits.kills < 6 || has(w, CRYSTALS[2]!)) return hear(w, 'You find nothing.');
            if (w.bits.banked.includes(CRYSTALS[2]!)) return;
            return add(w, CRYSTALS[2]!);
        }
        if (p.target === 'npc') {
            const npc = nearest(NPCS, p.name, w.at);
            return p.use ? USE[npc]!(w, p) : TALK[npc]!(w, p);
        }
        LOC[nearest(LOCS, p.name, w.at, p.option, p.tile)]!(w, p);
    },
    talk: (w, p) => {
        if (w.bits.foe) throw new Error(`in combat with ${w.bits.foe}`);
        TALK[p.npc ? nearest(NPCS, p.npc, w.at) : 'mad_skavid']!(w, p);
    },
    pickup: (w, p) => {
        const { item, count: n = 1, tiles } = p.items[0] as Params;
        const lies = SPAWNS.find(
            o =>
                objInfo(configName('obj', o.id)!)!.name === item &&
                tiles.some((t: any) => t.x === o.tile.x && t.z === o.tile.z),
        );
        if (!lies) throw new Error(`the map lays no ${item} there`);
        w.at = [lies.tile.x, lies.tile.z, 0];
        const obj = configName('obj', lies.id)!;
        while (count(w, obj) < n) {
            if (w.pack.length === 28) throw new Error('no room');
            add(w, obj);
        }
    },
    combat: w => {
        if (w.bits.grew !== 1 || has(w, 'ogretooth')) throw new Error("You don't need to fight him now.");
        // refused, and the fight goes on clicking
        if (w.bits.banked.includes('ogretooth')) return;
        add(w, 'ogretooth');
        w.bits.foe = '';
    },
    prayer: (w, p) => {
        w.bits.praying = (p.on ?? []) as string[];
    },
    wait: () => {},
};
const JOURNAL: ((b: Bits, w: W) => string | false)[] = [
    b => b.stage === 1 && 'I need to find evidence',
    b => b.stage >= 2 && b.stage <= 5 && 'Now I need to deal with the tribal ogres.',
    b => b.stage >= 2 && b.stage <= 5 && b.og === 2 && "I returned Og's stolen gold.",
    (b, w) =>
        b.stage >= 2 &&
        b.stage <= 5 &&
        b.og === 1 &&
        (has(w, 'stolen_gold') ? "I have Og's stolen gold;" : 'Og wants me to retrieve his stolen gold from Toban.'),
    b => b.stage >= 2 && b.stage <= 5 && b.grew === 2 && "I knocked out one of Gorad's teeth and gave it to Grew.",
    (b, w) =>
        b.stage >= 2 &&
        b.stage <= 5 &&
        b.grew === 1 &&
        (has(w, 'ogretooth')
            ? "I have one of Gorad's teeth; I should give it to Grew for a reward."
            : "Grew wants me to give him one of Gorad's teeth."),
    b => b.stage >= 2 && b.stage <= 5 && b.toban === 2 && 'I gave the bones to Toban.',
    (b, w) =>
        b.stage >= 2 &&
        b.stage <= 5 &&
        b.toban === 1 &&
        (has(w, 'dragon_bones') ? 'I have the dragon bones;' : 'Toban wants the bones of an adult dragon.'),
    b => b.stage >= 4 && b.stage <= 5 && 'I gave the ogre relic to the north west guard.',
    b => b.stage >= 2 && b.stage < 4 && b.looking && 'The north west guard wants a sign of friendship.',
    b => b.stage >= 2 && b.stage <= 5 && b.market === 1 && 'The north-east guard wants a surprise gift.',
    b => b.stage >= 2 && b.stage <= 5 && b.market === 2 && 'I gave the north-east guard a rock cake.',
    b => b.stage === 6 && 'I was given a map by the guard.',
    b => b.stage === 6 && b.words.includes('learning') && 'I have been taught a few words of the skavid language:',
    b => b.stage === 6 && b.words.includes('Ig.') && "'Cur bidith' - 'Ig'",
    b => b.stage === 6 && b.words.includes('Ar.') && "'Gor cur' - 'Ar'",
    b => b.stage === 6 && b.words.includes('Cur.') && "'Bidith tanath' - 'Cur'",
    b => b.stage === 6 && b.words.includes('Nod.') && "'Gor nod' - 'Nod'/'Tanath'",
    b => b.stage >= 7 && 'I was given a map by the guard. I found my way into the skavid caves.',
    b => b.stage >= 8 && 'I used some cave nightshade to distract the guard.',
    b => b.stage >= 9 && 'I tried to defeat the shamans, but they are protected',
    b => b.stage === 10 && 'He infused it into a magic ogre potion.',
    b => b.stage === 10 && b.kills === 6 && 'I killed all the ogre shamans.',
    b => b.stage === 11 && 'I have taken the crystals to the Watchtower wizard.',
];
const plain = (t: string) => t.replaceAll(/@\w{3}@/g, '').replaceAll(/\s+/g, ' ');
const levels = { agility: 80, mining: 64, herblore: 46, magic: 63, thieving: 57, prayer: 83, hitpoints: 80 };
const account = {
    levels,
    members: true,
    coins: 0,
    held: new Map(),
    worn: new Set(),
    quests: new Map(),
    met: new Set(),
} as unknown as Parameters<typeof planWay>[2]['account'];
const ways = new Map<string, boolean>();
const t = ([x, z, level = 0]: Tile) => ({ x, z, level });
/** On foot, by the map; the ladders, gates and swings are acts. */
const walks = (from: Tile, into: Tile): boolean => {
    const key = `${from.join()}>${into.join()}`;
    let ok = ways.get(key);
    if (ok === undefined) {
        const around = [-2, -1, 0, 1, 2].flatMap(x =>
            [-2, -1, 0, 1, 2].map(z => t([into[0] + x, into[1] + z, into[2]])),
        );
        ok = !!planWay(t(from), [t(into), ...around], { account, connectors: [], maxHops: 0 });
        ways.set(key, ok);
    }
    return ok;
};

const watchtower: PaperQuest<Bits> = {
    plan,
    id: 'itwatchtower',
    levels,
    tab: b => (b.stage === 0 ? 'none' : b.stage >= 13 ? 'done' : 'started'),
    way: (w, target) => {
        if (near(w.at, target) > 2 && !walks(w.at, target)) throw new Error(`no way to ${target.join()}`);
    },
    body: w => ({ prayer: 83, praying: w.bits.praying }),
    dialogOpen: w => w.bits.asked !== '',
    attacked: w => w.bits.foe !== '',
    bank: (w, item) => (w.bits.sawBank ? inBank(w, item) : undefined),
    // what fights him goes on fighting him; what the plan saw is forgotten
    logOut: w => {
        w.bits.asked = '';
        w.bits.sawBank = false;
        w.bits.praying = [];
    },
    died: w => {
        w.bits.foe = '';
    },
    journal: w => JOURNAL.flatMap(line => line(w.bits, w) || []).join(' '),
    acts: Object.fromEntries(
        plan.phases
            .filter(p => !['journal', 'travel'].includes(p.task!.name))
            .map((p): [string, Act] => [
                p.name,
                p.task!.name === 'items'
                    ? (w, params) => {
                          const mixed = MIX[p.name];
                          if (mixed) {
                              if (p.name === 'light') need(w, 'tinderbox');
                              if (p.name === 'grind') need(w, 'pestle_and_mortar');
                              if (['berry-mix', 'bones-mix'].includes(p.name) && w.bits.stage < 9)
                                  throw new Error('It might have unpredictable results...');
                              take(w, ...mixed[0]);
                              return add(w, mixed[1]);
                          }
                          const worn = JSON.stringify(params).includes('Dragonfire')
                              ? 'antidragonbreathshield'
                              : 'rune_scimitar';
                          if (w.worn.includes(worn)) return;
                          take(w, worn);
                          w.worn.push(worn);
                      }
                    : generic[p.task!.name]!,
            ]),
    ),
};
const fresh = (): W =>
    start(
        [2612, 3092, 0],
        {
            stage: 0,
            og: 0,
            grew: 0,
            toban: 0,
            wizard: [],
            looking: false,
            market: 0,
            gold: 0,
            words: [],
            kills: 0,
            foe: '',
            asked: '',
            banked: [],
            short: [],
            sawBank: false,
            praying: [],
        },
        [],
        ['rune_scimitar'],
    );

describe('watchtower from every state of a run', () => {
    const whole = play(watchtower, fresh());
    const stuck = (of: Parameters<typeof stuckFrom<Bits>>[2]) => stuckFrom(watchtower, whole.states, of);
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
    test('restarted with any number of fish, and the pack full or not', () => {
        expect(
            stuck(w =>
                // all of 0 to 27 passed on 2026-12-25
                [0, 1, 2, 3, 4, 5, 9, 14, 20, 27].flatMap(fish => {
                    const next = restarted(watchtower, w);
                    next.pack = next.pack.filter(e => e !== 'swordfish');
                    if (next.pack.length + fish > 28) return [];
                    next.pack.push(...Array<string>(fish).fill('swordfish'));
                    const full = structuredClone(next);
                    while (full.pack.length < 28) full.pack.push('bones');
                    return [next, full];
                }),
            ),
        ).toEqual([]);
    }, 300_000);
    test('restarted with a pack full of what the quest uses one of', () => {
        expect(
            stuck(w =>
                Object.values(GEAR)
                    .filter(e => /candle|vial|rope|guam|tinderbox|bat_bones|pestle/.test(e))
                    .map(e => {
                        const next = restarted(watchtower, w);
                        while (next.pack.length < 28) next.pack.push(e);
                        return next;
                    }),
            ),
        ).toEqual([]);
    }, 120_000);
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
    test('each item lost', () => expect(stuck(w => eachLost(watchtower, w, /^swordfish/))).toEqual([]), 60_000);
    test(
        'each item in the bank',
        () =>
            expect(
                stuck(w =>
                    // the bank is a walk away, and what is put off is put off out in the open
                    w.at[1] > 9000 || (w.at[2] ?? 0) > 0
                        ? []
                        : [...new Set(w.pack)].map(i => {
                              const next = restarted(watchtower, w);
                              next.at = [2612, 3092, 0];
                              next.bits.foe = '';
                              next.bits.banked = next.pack.filter(e => e === i);
                              next.pack = next.pack.filter(e => e !== i);
                              return next;
                          }),
                ),
            ).toEqual([]),
        60_000,
    );
    test(
        'the whole pack in the bank',
        () =>
            expect(
                stuck(w => {
                    const next = restarted(watchtower, w);
                    next.at = [2612, 3092, 0];
                    next.bits.foe = '';
                    next.bits.banked = next.pack;
                    next.pack = [];
                    return [next];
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
