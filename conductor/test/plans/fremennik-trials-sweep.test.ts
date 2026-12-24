// Every state a run of The Fremennik Trials comes through, and from each: a restart, a death, and each item lost.
// What the acts do is read off server/content/scripts/quests/quest_viking and the scripts of the shops and altars around it.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/fremennik-trials';
import {
    type Act,
    bankBy,
    dead,
    eachBanked,
    eachLost,
    gain,
    has,
    hear,
    killed,
    landing,
    locScript,
    misplaced,
    need,
    owns,
    type Paper,
    type PaperQuest,
    pay,
    play,
    restarted,
    start,
    stuckFrom,
    swap,
    take,
    type Tile,
    viewAt,
} from './paper-quest';

interface Bits {
    begun: boolean;
    votes: number;
    swensen: number;
    manni: number;
    sigli: number;
    thorvald: number;
    peer: number;
    olaf: number;
    sigmund: number;
    stew: string[];
    cracker: boolean;
    lowKeg: boolean;
    disks: number;
    chest: boolean;
    hp: number;
    prayer: number;
    draugen: boolean;
    /** A wolf of the forest has hold of the bot. */
    wolf: boolean;
    koschei: null | { form: number; blows: number; hits: boolean };
    done: boolean;
}
type W = Paper<Bits>;

// ---- the dialogs ----
type Choice = string | { maybe: string };
/** Answers `pages` with the talk's choices, as actions/talk.ts does; the texts chosen. */
const answer = (params: Record<string, unknown>, ...pages: string[][]): string[] => {
    const choices = (params.choices ?? []) as Choice[];
    let i = 0;
    const chosen = pages.map(page => {
        for (; i < choices.length; i++) {
            const c = choices[i]!;
            const re = new RegExp(typeof c === 'string' ? c : c.maybe, 'i');
            const option = page.find(o => re.test(o));
            if (option) {
                i++;
                return option;
            }
            if (typeof c === 'string') break;
        }
        throw new Error(`no choice for ${page.join(' | ')}`);
    });
    if (choices.slice(i).some(c => typeof c === 'string')) throw new Error('the dialog closed with choices left');
    return chosen;
};
const YES_NO = ['Yes', 'No'];
const trading = (w: W) => w.bits.sigmund > 0 && w.bits.sigmund < 15;
const TOPICS = ["Ask about the Merchant's trial", 'Ask about becoming a Fremennik'];
/** Talks about the trials, past the question which: what is asked after it is `pages`. */
const ofTrials = (w: W, params: Record<string, unknown>, ...pages: string[][]) => {
    if (!w.bits.begun) throw new Error('he does not talk to an outerlander');
    const said = answer(params, ...(trading(w) ? [TOPICS] : []), ...pages);
    if (trading(w) && said[0] !== TOPICS[1]) throw new Error('asked about the trade');
};
const ofTrade = (w: W, params: Record<string, unknown>, ...pages: string[][]) => {
    if (!trading(w)) throw new Error('no trade on');
    if (answer(params, TOPICS, ...pages)[0] !== TOPICS[0]) throw new Error('asked about the trials');
};
/** One is asked at the stages the script lists, and leaves it at `to`. */
const asks =
    (to: number, ...from: number[]): Act<Bits> =>
    (w, p) => {
        ofTrade(w, p);
        if ([to, ...from].includes(w.bits.sigmund)) w.bits.sigmund = to;
    };
const trades =
    (wants: string, gives: string): Act<Bits> =>
    (w, p) => {
        need(w, wants);
        ofTrade(w, p);
        swap(w, wants, gives);
    };
const vote = (w: W) => void w.bits.votes++;
const both = (names: string[], act: Act<Bits>) => Object.fromEntries(names.map(n => [n, act]));

const GOODS = [
    'viking_song',
    'viking_new_boots',
    'viking_map_to_hunting_grounds',
    'viking_bowstring',
    'viking_unique_fish',
    'viking_another_map',
    'viking_weather_forecast',
    'viking_champion_token',
    'viking_legendary_cocktail',
    'viking_promissary_note',
    'viking_promissary_note2',
    'viking_promissary_note3',
];
const TALISMAN = 'viking_draugen_talisman_uncharged';
const BOUND = 'viking_draugen_talisman';

// ---- the places nothing walks into or out of ----
const region = ([x, z, level = 0]: Tile): string => {
    if (z > 10_060 && level === 2) return 'arena';
    if (z > 9_900) return 'maze';
    if (x >= 2628 && x <= 2639 && z >= 3659 && z <= 3666)
        return level === 2 ? 'upstairs' : level === 0 ? (x < 2634 ? 'west room' : 'east room') : 'town';
    // the spinning wheel upstairs in Seers: a walk takes the ladder
    return level === 0 || x > 2700 ? 'town' : 'over the arena';
};
const to =
    (at: Tile): Act<Bits> =>
    w =>
        void (w.at = at);
/** Uses the loc on a tile, by its own script. */
const through =
    (loc: Tile): Act<Bits> =>
    w =>
        void (w.at = landing(locScript(loc), w.at));

const search =
    (item: string, unless: (w: W) => boolean = () => false): Act<Bits> =>
    w => {
        if (!has(w, item) && !unless(w)) gain(w, item);
        else hear(w, 'You find nothing of interest.');
    };
const uses =
    (from: string | string[], into: string | string[]): Act<Bits> =>
    w =>
        swap(w, from, into);
const stew =
    (item: string): Act<Bits> =>
    w => {
        take(w, item);
        if (!w.bits.stew.includes(item)) w.bits.stew = [...w.bits.stew, item].toSorted();
        if (w.bits.stew.length === 4) w.bits.olaf = Math.max(w.bits.olaf, 5);
    };
const lalli: Act<Bits> = (w, p) => {
    if (w.bits.olaf >= 5) {
        answer(p);
        if (!owns(w, 'viking_golden_fleece')) gain(w, 'viking_golden_fleece');
    } else if (has(w, 'vt_useless_rock')) {
        answer(p);
        w.bits.olaf = 4;
    } else {
        answer(p, ['Other human?', "No, honest, you're REALLY clever.", 'Can I give you a present?']);
        w.bits.olaf = 2;
    }
};
const askeladden: Act<Bits> = (w, p) => {
    ofTrials(w, p);
    if (owns(w, 'vt_useless_rock') || w.bits.olaf < 2 || w.bits.olaf === 7) return;
    gain(w, 'vt_useless_rock');
    w.bits.olaf = Math.max(w.bits.olaf, 3);
};
const drinks: Act<Bits> = (w, p) => {
    need(w, 'viking_beerkeg');
    ofTrials(w, p, YES_NO);
    take(w, 'viking_beerkeg');
    if (!w.bits.lowKeg) return;
    w.bits.manni = 2;
    w.bits.lowKeg = w.bits.cracker = false;
    vote(w);
    hear(w, "Congratulations! You have completed the Revellers' trial.");
};
const sigli: Act<Bits> = (w, p) => {
    if (w.bits.sigli === 0) {
        ofTrials(w, p, ["What's a Draugen?", 'Forget it.'], YES_NO);
        gain(w, TALISMAN);
        w.bits.sigli = 1;
        return;
    }
    ofTrials(w, p);
    if (w.bits.sigli === 2 && has(w, BOUND)) {
        w.pack = w.pack.filter(i => i !== BOUND && i !== TALISMAN);
        w.bank = w.bank.filter(i => i !== BOUND && i !== TALISMAN);
        w.bits.sigli = 3;
        vote(w);
    } else if (w.bits.sigli === 2 ? !w.bank.includes(BOUND) : !owns(w, TALISMAN)) {
        gain(w, TALISMAN);
        w.bits.sigli = 1;
    }
};
const hunt: Act<Bits> = w => {
    need(w, TALISMAN);
    w.bits.draugen = true;
};
const kill: Act<Bits> = w => {
    if (!w.bits.draugen) throw new Error('no Draugen');
    w.bits.draugen = false;
    w.bits.sigli = 2;
    w.pack = w.pack.filter(i => i !== TALISMAN);
    gain(w, BOUND);
};
const enterHouse: Act<Bits> = w => {
    if (w.pack.length || w.worn.length) throw new Error('Peer lets nobody in who carries anything');
    w.at = [2631, 3665];
};
const deposit: Act<Bits> = (w, p) => {
    const { thorvald, peer } = w.bits;
    const equipment = 'Ask about depositing your equipment';
    if (thorvald === 1) {
        const [topic] = answer(
            p,
            trading(w) ? [TOPICS[0]!, TOPICS[1]!, equipment] : [TOPICS[1]!, equipment],
            // asked by the topic chosen: his own trial's question, or the deposit's
            ((p.choices ?? []) as Choice[]).some(c =>
                new RegExp(typeof c === 'string' ? c : c.maybe, 'i').test(equipment),
            )
                ? ['Bank your equipment', "Don't bank your equipment"]
                : YES_NO,
        );
        if (topic !== equipment && (peer === 0 || peer === 3)) throw new Error('no deposit offered');
    } else {
        if (peer === 0 || peer === 3) throw new Error('no deposit offered');
        ofTrials(w, p, YES_NO);
    }
    w.pack = [];
    w.worn = [];
};
const MAX_HIT = 8;
/** A fight without food: the low-HP guard ends it at half the Hitpoints, and the bot gets out of the arena. */
const koschei =
    (phase: string, protects: boolean, last: boolean): Act<Bits> =>
    w => {
        const { bits } = w;
        if (!bits.koschei) throw new Error('nobody to fight');
        const low = () => {
            if (bits.hp > hitpoints / 2) return;
            through([2672, 10099, 2])(w, {});
            bits.koschei = null;
            throw new Error('low Hitpoints: out of the arena');
        };
        low();
        if (last) {
            if (bits.koschei.form !== 4) throw new Error('not the last form');
            bits.koschei.hits = true;
            return;
        }
        const until = plan.phases.find(p => p.name === phase)!.until;
        while (bits.koschei.form < 4) {
            if (protects && bits.prayer === 0) throw new Error('no prayer');
            if (!protects) bits.hp -= MAX_HIT;
            low();
            if (until?.(viewAt(viking, w))) return;
            // a form unguarded takes more off the bot than it has to spare
            if (protects || ++bits.koschei.blows % 8 === 0) bits.koschei.form++;
        }
        bits.prayer = 0;
        hear(w, 'You are the strongest I have met. I will hold back no longer!');
    };
const lose: Act<Bits> = w => {
    const { bits } = w;
    if (!bits.koschei?.hits) return;
    bits.koschei = null;
    bits.thorvald = 2;
    vote(w);
    bits.hp = hitpoints;
    bits.prayer = 70;
    w.at = landing('[label,viking_honour_death]');
    hear(w, "Congratulations! You have passed the warrior's trial!");
};
let hitpoints = 76;

const WANTS: Record<number, string> = {
    3: 'The bard is looking for some new boots...',
    4: 'The shopkeeper is looking for a tax reduction...',
    5: 'The chieftan wants a map of new hunting grounds...',
    6: 'The hunter is looking for a custom bowstring...',
    7: 'The armourer is looking for a rare inedible fish...',
    8: 'The fisherman is looking for a map of fishing spots...',
    9: 'The navigator is looking for a weather forecast...',
    10: 'The seer is looking for a warrior to be his bodyguard...',
    11: 'The warrior is looking for a champions token...',
    12: 'The reveller is looking for a legendary cocktail...',
    13: 'All Askeladden wants is some money!',
};
const trialLine = (who: string, stage: number, won: number) =>
    stage === won ? [`I now have the ${who}'s vote at the council`] : stage > 0 ? [`The ${who} will vote for me`] : [];

const names: Record<string, string[]> = {
    Coins: ['coins'],
    Tinderbox: ['tinderbox'],
    Beer: ['beer'],
    Knife: ['knife'],
    'Raw shark': ['raw_shark'],
    Onion: ['onion'],
    Potato: ['potato'],
    Cabbage: ['cabbage'],
};
/** What the bank answers to an intent; a quest item it has only when one was put there. */
const intent = (asked: string): string[] =>
    !asked.startsWith('{')
        ? []
        : /axe/i.test(asked) && !/battleaxe|scimitar/i.test(asked)
          ? ['rune_axe']
          : /food/i.test(asked)
            ? ['lobster']
            : ['rune_scimitar'];

export const viking: PaperQuest<Bits> = {
    plan,
    id: 'viking',
    levels: { Woodcutting: 56, Crafting: 70, Fletching: 25 },
    tab: b => (b.done ? 'done' : b.begun ? 'started' : 'none'),
    npcs: w => [
        ...(w.bits.wolf ? [{ npc: 'viking_wolf', attacks: true }] : []),
        ...(w.bits.draugen ? [{ npc: 'viking_draugen', attacks: true }] : []),
        ...(w.bits.koschei
            ? [
                  {
                      npc: `viking_enemy${w.bits.koschei.form}`,
                      maxHp: w.bits.koschei.hits ? 255 : 100,
                      attacks: true,
                  },
              ]
            : []),
    ],
    body: w => ({ hp: w.bits.hp, maxHp: hitpoints, prayer: w.bits.prayer }),
    way: (w, target) => {
        const [from, into] = [region(w.at), region(target)];
        if (from !== into) throw new Error(`no way from ${from} to ${into}`);
    },
    logOut: w => {
        w.bits.draugen = w.bits.wolf = false;
        w.bits.koschei = null;
    },
    // death.rs2: one Hitpoint left
    died: w => {
        w.bits.hp = 1;
    },
    journal: ({ bits: b, pack }) =>
        [
            'I spoke to Brundt the Fremennik chieftan.',
            ...trialLine('Navigator', b.swensen, 2),
            ...(b.sigmund > 0 && b.sigmund < 15 ? ['The Merchant will vote for me if I can pass his trial.'] : []),
            WANTS[b.sigmund] ?? '',
            ...((b.sigmund < 5 || b.sigmund > 13) && pack.some(i => GOODS.includes(i))
                ? ['I should use my trade goods to try and get the flower']
                : []),
            ...(b.sigmund === 15 ? ["I now have the Merchant's vote at the council."] : []),
            ...trialLine('Hunter', b.sigli, 3),
            ...trialLine('Seer', b.peer, 3),
            ...trialLine('Warrior', b.thorvald, 2),
            ...trialLine('Reveller', b.manni, 2),
            ...trialLine('Bard', b.olaf, 7),
        ].join(' '),
    acts: {
        'seers-down': to([2715, 3470]),
        kit: bankBy(asked => names[asked] ?? intent(asked)),
        wield: w => {
            swap(w, 'rune_scimitar', []);
            w.worn = ['rune_scimitar'];
        },
        'brundt-start': (w, p) => {
            answer(p, ['Do you have any quests?'], ['Yes, I am interested.'], ['I want to become a Fremennik!']);
            w.bits.begun = true;
        },
        ...both(['yrsa-door', 'swensen-door'], () => {}),
        'olaf-door': w => {
            if (w.run.last?.phase === 'olaf-door') throw new Error('it stands open');
        },
        'start-sigmund': (w, p) => {
            answer(p, YES_NO);
            w.bits.sigmund = 1;
        },
        'ask-sailor': asks(2, 1),
        'ask-olaf': asks(3, 2, 11),
        'ask-yrsa': asks(4, 3),
        'ask-brundt': asks(5, 4, 11),
        'ask-sigli': asks(6, 5, 9, 12, 13),
        'ask-skul': asks(7, 6, 12),
        'ask-fisher': asks(8, 7),
        'ask-swensen': asks(9, 8, 10),
        'ask-peer': asks(10, 9, 11, 12),
        'ask-thorvald': asks(11, 10, 12),
        'ask-manni': asks(12, 11, 13),
        'ask-thora': asks(13, 12),
        ...both(['start-olaf', 'start-olaf-later'], (w, p) => {
            ofTrials(w, p, YES_NO);
            w.bits.olaf = 1;
        }),
        ...both(
            [
                'start-sigli',
                'start-sigli-later',
                'sigli-finish',
                'sigli-finish-later',
                'sigli-again',
                'sigli-again-later',
            ],
            sigli,
        ),
        ...both(['start-swensen', 'start-swensen-later'], (w, p) => {
            ofTrials(w, p, YES_NO);
            w.bits.swensen = 1;
        }),
        ...both(['start-manni', 'start-manni-later'], (w, p) => {
            ofTrials(w, p, YES_NO);
            w.bits.manni = 1;
        }),
        ...both(['start-peer', 'start-peer-later'], (w, p) => {
            ofTrials(w, p, YES_NO, YES_NO);
            w.bits.peer = 1;
            w.pack = [];
            w.worn = [];
        }),
        ...both(['start-thorvald', 'start-thorvald-later'], (w, p) => {
            ofTrials(w, p, YES_NO);
            w.bits.thorvald = 1;
        }),
        'maze-enter': through([2644, 3657]),
        'maze-p1': through([2631, 10002]),
        'maze-p2': through([2639, 10015]),
        'maze-p3': through([2656, 10004]),
        'maze-p4': through([2665, 10018]),
        'maze-p5': through([2630, 10023]),
        'maze-p6': through([2656, 10037]),
        'maze-p7': through([2666, 10029]),
        'maze-exit': w => {
            through([2665, 10037])(w, {});
            if (w.bits.swensen === 1) vote(w);
            w.bits.swensen = 2;
        },
        ...both(['draugen-locate', 'draugen-locate-b', 'draugen-locate-c'], hunt),
        ...both(['draugen-fight', 'draugen-fight-b', 'draugen-met'], kill),
        // auto-retaliate ends a fight the plan only waits for
        ...both(['wolf-fight', 'wolf-met', 'unread'], w => void (w.bits.wolf = false)),
        'draugen-bound': () => {},
        'olaf-branch': w => {
            need(w, 'rune_axe');
            gain(w, 'viking_musical_tree_branch');
        },
        'olaf-craft': w => {
            need(w, 'knife');
            swap(w, 'viking_musical_tree_branch', 'viking_unstrung_lyre');
        },
        ...both(['olaf-lalli', 'olaf-fleece'], lalli),
        ...both(['olaf-rock', 'olaf-rock-later'], askeladden),
        'chain-askeladden': (w, p) => {
            if (w.bits.sigmund !== 13 || [...GOODS, 'viking_rare_flower'].some(g => has(w, g)))
                throw new Error('he has nothing to offer');
            ofTrade(w, p, YES_NO);
            pay(w, 5000);
            gain(w, 'viking_promissary_note2');
        },
        'chain-thora': trades('viking_promissary_note2', 'viking_legendary_cocktail'),
        'chain-manni': trades('viking_legendary_cocktail', 'viking_champion_token'),
        'chain-thorvald': trades('viking_champion_token', 'viking_promissary_note3'),
        'chain-peer': trades('viking_promissary_note3', 'viking_weather_forecast'),
        'chain-swensen': trades('viking_weather_forecast', 'viking_another_map'),
        'chain-fisher': trades('viking_another_map', 'viking_unique_fish'),
        'chain-skul': trades('viking_unique_fish', 'viking_bowstring'),
        'chain-sigli': trades('viking_bowstring', 'viking_map_to_hunting_grounds'),
        'chain-brundt': trades('viking_map_to_hunting_grounds', 'viking_promissary_note'),
        'chain-yrsa': trades('viking_promissary_note', 'viking_new_boots'),
        'chain-olaf': trades('viking_new_boots', 'viking_song'),
        'chain-sailor': trades('viking_song', 'viking_rare_flower'),
        'chain-sigmund': w => {
            take(w, 'viking_rare_flower');
            w.bits.sigmund = 15;
            vote(w);
        },
        'stew-onion': stew('onion'),
        'stew-potato': stew('potato'),
        'stew-cabbage': stew('cabbage'),
        'stew-rock': stew('vt_useless_rock'),
        'olaf-spin': w => {
            need(w, 'viking_golden_fleece');
            swap(w, 'viking_golden_fleece', 'viking_golden_wool');
        },
        'olaf-string': uses(['viking_golden_wool', 'viking_unstrung_lyre'], 'viking_strung_lyre'),
        'olaf-altar': w => {
            swap(w, ['raw_shark', 'viking_strung_lyre'], 'viking_enchanted_strung_lyre');
        },
        'olaf-play': w => {
            need(w, 'viking_enchanted_strung_lyre');
            swap(w, 'viking_enchanted_strung_lyre', 'viking_strung_lyre');
            w.bits.olaf = 7;
            w.bits.stew = [];
            vote(w);
            hear(w, "Congratulations! You have completed the Bard's Trial!");
        },
        'olaf-after': () => {},
        'keg-buy': (w, p) => {
            answer(p, ['Talk about the Murder Mystery Quest', 'Talk about the Fremennik Trials'], YES_NO);
            pay(w, 250);
            gain(w, 'viking_low_alcahol_beerkeg');
        },
        'keg-workman': uses('beer', 'viking_firecracker'),
        'keg-light': w => {
            need(w, 'tinderbox');
            swap(w, 'viking_firecracker', 'viking_firecracker_lit');
        },
        'keg-pipe': w => {
            take(w, 'viking_firecracker_lit');
            w.bits.cracker = true;
        },
        'keg-beer': w => {
            if (owns(w, 'viking_beerkeg')) throw new Error('You already have a keg of beer.');
            gain(w, 'viking_beerkeg');
        },
        'keg-swap': w => {
            need(w, 'viking_beerkeg');
            if (!w.bits.cracker) {
                hear(w, "I'm going to have to find some way to distract this guy while I cheat...");
                throw new Error('Manni looks on');
            }
            take(w, 'viking_low_alcahol_beerkeg');
            w.bits.lowKeg = true;
        },
        'keg-drunk': () => {},
        ...both(['keg-drink', 'keg-drink-later'], drinks),
        ...both(['peer-bank', 'peer-bank-later'], deposit),
        'peer-riddle': w => {
            if (w.bits.peer === 2) {
                enterHouse(w, {});
                throw new Error('the door opened no combination lock');
            }
            if (w.bits.peer !== 1) throw new Error('no riddle');
            w.bits.peer = 2;
            hear(w, 'You have solved the riddle!');
        },
        'peer-enter': w => {
            if (w.bits.peer !== 2) throw new Error('the door is locked');
            enterHouse(w, {});
        },
        'peer-up': through([2631, 3663]),
        'peer-east-up': through([2636, 3663]),
        'peer-down': w => void (w.at = landing('[oploc1,viking_seer_trapdoor_open]', w.at)),
        'peer-trapdoor': () => {},
        'peer-unicorn': w => {
            if (w.bits.disks > 0) hear(w, 'There is a hole in this unicorn head where a left eye should be.');
            else if (!has(w, 'viking_red_wooden_coin')) gain(w, 'viking_red_wooden_coin');
        },
        'peer-bull': w => {
            if (w.bits.disks > 1) hear(w, 'There is a hole in this bull head where a right eye should be.');
            else if (!has(w, 'viking_uncoloured_wooden_coin')) gain(w, 'viking_uncoloured_wooden_coin');
        },
        'peer-herring': search('viking_red_herring', w => w.bits.disks > 1),
        'peer-cook': uses('viking_red_herring', ['herring', 'viking_red_splat']),
        'peer-dye': uses(['viking_red_splat', 'viking_uncoloured_wooden_coin'], 'viking_red_wooden_coin'),
        'peer-mural': w => {
            take(w, 'viking_red_wooden_coin');
            w.bits.disks++;
            if (w.bits.disks === 2) gain(w, 'viking_vase_lid');
        },
        'peer-lid': w => {
            if (w.bits.disks < 2) throw new Error('something is missing');
            if (!has(w, 'viking_vase_lid')) gain(w, 'viking_vase_lid');
        },
        'peer-jug-search': search('viking_jug_empty'),
        'peer-bucket-search': search('viking_bucket_empty'),
        ...both(['peer-fill-1', 'peer-fill-2'], uses('viking_bucket_empty', 'viking_bucket_5')),
        'peer-pour-1': uses(['viking_bucket_5', 'viking_jug_empty'], ['viking_bucket_2', 'viking_jug_3']),
        'peer-drain': uses('viking_jug_3', 'viking_jug_empty'),
        'peer-pour-2': uses(['viking_bucket_2', 'viking_jug_empty'], ['viking_bucket_empty', 'viking_jug_2']),
        'peer-pour-4': uses(['viking_bucket_5', 'viking_jug_2'], ['viking_bucket_4', 'viking_jug_3']),
        'peer-scales': w => {
            need(w, 'viking_bucket_4');
            w.bits.chest = true;
            gain(w, 'viking_airtight_vase');
        },
        'peer-vase-water': uses('viking_airtight_vase', 'viking_airtight_vase_water'),
        'peer-seal': uses(['viking_vase_lid', 'viking_airtight_vase_water'], 'viking_airtight_vase_with_lid_water'),
        'peer-freeze': uses('viking_airtight_vase_with_lid_water', 'viking_key_in_ice'),
        'peer-melt': uses('viking_key_in_ice', 'viking_key'),
        'peer-exit': w => {
            need(w, 'viking_key');
            w.pack = w.pack.filter(i => i === 'herring');
            w.at = [2636, 3668];
            if (w.bits.peer < 3) vote(w);
            w.bits.peer = 3;
            hear(w, 'You unlock the door with your key.');
        },
        'koschei-herring': w => take(w, 'herring'),
        'koschei-pray': w => void (w.bits.prayer = 70),
        'to-heal': w => {
            w.at = [3185, 3440];
            w.bits.hp = hitpoints;
        },
        'koschei-food': bankBy(() => ['lobster']),
        'koschei-eat': w => {
            take(w, 'lobster');
            w.bits.hp = hitpoints;
        },
        'koschei-enter': w => {
            if (w.bits.thorvald !== 1) throw new Error('Thorvald stops you');
            if ([...w.pack, ...w.worn].some(i => /scimitar|axe/.test(i))) throw new Error('no weapons in there');
            w.at = landing('[oploc2,viking_warrior_ladder]');
            w.bits.koschei = { form: 1, blows: 0, hits: false };
        },
        'koschei-again': w => {
            through([2672, 10099, 2])(w, {});
            w.bits.koschei = null;
        },
        'koschei-fight': koschei('koschei-fight', false, false),
        'koschei-guarded': koschei('koschei-guarded', true, false),
        'koschei-strike': koschei('koschei-strike', false, true),
        'koschei-last-0': lose,
        'koschei-last-1': lose,
        'koschei-after': () => {},
        'koschei-exit': through([2672, 10099, 2]),
        ...both(
            ['koschei-down', 'koschei-down-b', 'koschei-down-c'],
            w => void (w.at = landing('[oploc1,viking_warrior_ladder_down]', w.at)),
        ),
        'brundt-finish': w => {
            if (w.bits.votes !== 7) throw new Error(`${w.bits.votes} votes`);
            w.bits.done = true;
        },
    },
};

const fresh = (): W =>
    start(
        [2727, 3493],
        {
            begun: false,
            votes: 0,
            swensen: 0,
            manni: 0,
            sigli: 0,
            thorvald: 0,
            peer: 0,
            olaf: 0,
            sigmund: 0,
            stew: [],
            cracker: false,
            lowKeg: false,
            disks: 0,
            chest: false,
            hp: hitpoints,
            prayer: 70,
            draugen: false,
            wolf: false,
            koschei: null,
            done: false,
        },
        [],
        [],
    );

/** Restarted with a wolf of the forest at the bot. */
const bitten = (w: W) => {
    const next = killed(w);
    next.bits.wolf = true;
    return next;
};

/** Peer's house keeps what is found in it: none of that reaches a bank. */
const outside = (w: W) => !/room|upstairs/.test(region(w.at));

test('the plan names and places who and what the content has', () =>
    expect(misplaced(plan, /Draugen|Koschei/)).toEqual([]));

/** Each plays the plan from every state: on a loaded machine that takes long. */
const WIDE = 60_000;
describe.each([76, 99])('fremennik-trials from every state of a run, %i Hitpoints', max => {
    hitpoints = max;
    const plain = play(viking, fresh());
    // what more Hitpoints change is the arena's fight
    const states = max === 76 ? plain.states : plain.states.filter(s => s.world.bits.peer === 3);
    const stuck = (of: Parameters<typeof stuckFrom<Bits>>[2]) => {
        hitpoints = max;
        return stuckFrom(viking, states, of);
    };
    test('the plain run ends the quest, and never leaves the arena before the loss', () => {
        expect(plain.stuck).toBeUndefined();
        expect(plain.path.filter(p => /^koschei-(enter|again)$/.test(p))).toEqual(['koschei-enter']);
    });
    test('restarted', () => expect(stuck(w => [restarted(viking, w)])).toEqual([]), WIDE);
    /** Until the journal is read nothing is done but finish the fight. */
    const onAGuess = (w: W) => {
        const { path } = play(viking, w);
        return path
            .slice(0, Math.max(0, path.indexOf('journal-read')))
            .filter(p => !/^(draugen-met|wolf-met|unread|unread-talk|koschei-.*|to-heal)$/.test(p));
    };
    test(
        'killed in a fight, and begun again while it goes on',
        () => {
            const fights = states.filter(s => s.world.bits.draugen || s.world.bits.koschei);
            expect(new Set(fights.map(s => s.phase)).size).toBeGreaterThan(max === 76 ? 3 : 2);
            expect(stuck(w => (w.bits.draugen || w.bits.koschei ? [killed(w)] : []))).toEqual([]);
            expect(fights.flatMap(s => onAGuess(killed(s.world)))).toEqual([]);
        },
        WIDE,
    );
    test(
        'killed while a wolf has hold of the bot',
        () => {
            const inTown = states.filter(s => region(s.world.at) === 'town' && s.world.bits.begun);
            expect(stuck(w => (region(w.at) === 'town' ? [bitten(w)] : []))).toEqual([]);
            expect(inTown.flatMap(s => onAGuess(bitten(s.world)))).toEqual([]);
        },
        WIDE,
    );
    test('each form of Koschei, killed there', () => {
        const [enter] = states.filter(s => s.phase === 'koschei-fight');
        for (const form of [1, 2, 3, 4]) {
            const w = killed(enter!.world);
            w.bits.koschei = { form, blows: 0, hits: false };
            if (form === 4) w.bits.prayer = 0;
            expect({ form, stuck: play(viking, w).stuck }).toEqual({ form, stuck: undefined });
        }
    });
    test('dead, with nothing left', () => expect(stuck(w => [dead(viking, w)])).toEqual([]), WIDE);
    test(
        'dead, the three things of most worth kept',
        () => expect(stuck(w => [{ ...dead(viking, w), pack: ['rune_scimitar', 'rune_axe'] }])).toEqual([]),
        WIDE,
    );
    test(
        'each quest item in the bank',
        () => {
            expect(stuck(w => (outside(w) ? eachBanked(viking, w, /^(viking|vt)_/) : []))).toEqual([]);
        },
        WIDE,
    );
    test('the trades go on from the goods in the bank, not from a second 5,000 coins', () => {
        const at = states
            .filter(s => s.phase === 'chain-peer')
            .flatMap(s => eachBanked(viking, s.world, /^viking_prom/));
        for (const w of at) expect(play(viking, w).path).not.toContain('chain-askeladden');
        expect(max === 76 ? at.length : 1).toBeGreaterThan(0);
    });
    test('each item lost', () => expect(stuck(w => eachLost(viking, w, /^lobster/))).toEqual([]), WIDE);
});
