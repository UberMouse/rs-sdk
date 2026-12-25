// Shades of Mort'ton to done (50,000 Crafting and 50,000 Herblore XP), then Crafting 99 on the walls of its temple with the
// Flamtaer hammer: 92 Crafting XP a tick measured from 68 to 99, against 65 for Entrana glass (plans/entrana-glass.ts, the fallback).
// Goes after serum-diary. [server scripts: quests/quest_mortton, minigames/game_mortton]
//   * Serum 207 (Tarromin from the Smashed table, a Vial of water, Ashes) cures Razmire or Ulsquire for 200 ticks a dose.
//   * Razmire's job is five Loar shades; he takes two remains, Ulsquire one, the pyre one. Then Razmire trades, and Ulsquire,
//     asked about the temple, lets the bot repair it.
//   * With every wall up the altar shows: light it, dip Olive oil (sacred oil: the pyre logs) and a Serum 207, which then
//     cures Razmire for good. Sacred oil on logs, logs and remains on a pyre, light it, tell Ulsquire.
//   * A set (1 Plank, 1 Limestone brick, 5 Swamp paste) is 800 units of wall, 10,000 XP. Paste rises 4% a unit bought and
//     comes back one in 10 ticks: 8 sets a trip cost some 300 coins each, 12 some 360, for the ticks of a visit less.
// The stage is read from the quest's journal, everything else from what is held or seen, so a restart goes on. A death
// goes back for coins and Ashes; one that loses the serum before Razmire is cured for good needs a banked Tarromin: no shop
// sells one, the ghasts drop one in 28 kills. So the last holy dose is Razmire's, and the pack makes room for sets: each trip
// before the altar costs a dose.
import { FOODS, PLAIN_FOOD } from '@conductor/lib/food';
import { mayTake } from '@conductor/lib/ground-owner';
import { exact, AXE, type ItemSpec, tiers } from '@conductor/lib/intents';
import { phase, type PlanView } from '@conductor/lib/plan';
import { inFight } from '@conductor/lib/interrupts';
import { exactName } from '@conductor/lib/items';
import { place } from '@conductor/lib/places';
import { stageIn, stageIs, stageStale } from '@conductor/lib/quest-stage';
import { MAX_XP } from '@conductor/lib/xp';
import {
    all,
    any,
    type Cond,
    drop,
    fight,
    finished,
    give,
    go,
    inBox,
    inv,
    nearLoc,
    not,
    op,
    questSteps,
    raw,
    search,
    started,
    tally,
    talk,
    task,
    use,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';
import { owned, xpOf } from '@conductor/plans/lib/ironman';
import { doseGiven, RAZMIRE as RAZMIRE_SHELF, VIAL_POOL } from '@conductor/plans/lib/shelves';
import { nearNpc } from '@conductor/plans/lib/view';
import bankTask from '@conductor/tasks/bank';
import fill from '@conductor/tasks/fill';
import herblore from '@conductor/tasks/herblore';
import firemaking from '@conductor/tasks/firemaking';
import items from '@conductor/tasks/items';
import disengage from '@conductor/tasks/disengage';
import journal from '@conductor/tasks/journal';
import pickup from '@conductor/tasks/pickup';
import shop from '@conductor/tasks/shop';
import temple, { TEMPLE_MIN_CRAFTING } from '@conductor/tasks/temple';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';
import { SWORDFISH } from '@conductor/plans/lib/named';
import { supplyCost } from '@conductor/plans/lib/supply';

const ID = 'mortton';
const MET = ['quest:druidspirit>=1', 'quest:priestperil>=61'];

/** Coins the leg takes from Crafting 82: 13,000 the hammer, the rest some 64 sets. */
export const MORTTON_COINS = 34_000;
const HAMMER_PRICE = 13_000;
/** What a trip's sets cost at most from a full shelf: 40 paste climb from 31 to 79 coins. */
const TRIP_COINS = 2_800;
const BUILDERS = { title: 'Razmire Builders Merchants.' };
/** What one set costs at most in such a trip. */
const FULL_SET_COINS = 300;
const SMALL_COINS = 200;
/** 800 units at 1 XP a 2 units and the 25x rate, less the halves each swing drops. */
export const XP_PER_SET = 9_800;
export const TRIP_SETS = 8;
const PASTE_PER_SET = 5;
/** What a lot of ten may cost apiece with no coins to spare: above a trip's own climb (79 and some 30) others drained the shelf, which is waited for. */
const MAX_PASTE_PRICE = 100;
const MAX_BRICK_PRICE = 60;
const MAX_PLANK_PRICE = 10;
/** What a set costs from an empty shelf. */
const DEAR_SET_COINS = 1_040;
/** quest_mortton.rs2 `mortton_quest_complete`, at the 25x rate. */
const QUEST_CRAFTING = 50_000;

// ---- held ----
const HAMMER = 'Flamtaer hammer';
const PLANK = 'Plank';
const BRICK = 'Limestone brick';
const PASTE = 'Swamp paste';
/**
 * Sets from an emptied shelf that leave the later legs their coins (`PlanView.purse`). Counted at the dearest, whatever the
 * shelf held when last seen; a bank not seen yet counts as empty.
 */
const dearSets = (v: PlanView): number => Math.max(0, Math.floor((owned(v, 'Coins') - v.purse.keep) / DEAR_SET_COINS));
/**
 * What one set may cost now, by the shelf as last seen: up to 1,032 coins from one others have emptied. While the later legs
 * keep theirs (`dearSets`) it is paid, else the shelf is waited for: a set is
 * 151 ticks of the glass that would make the XP else (64.7 XP a tick), at most 121 here (7,771 for 64 sets, the quest with
 * them), and the 700 coins more are some 40 ticks of the knights'. A wait for a cheaper shelf costs more than it saves.
 */
export const setCoins = (v: PlanView): number => {
    if (!dearSets(v)) return FULL_SET_COINS;
    const more = (item: string, count: number) => ({ item, count: v.inv(item) + count });
    const trip = supplyCost(
        v,
        [more(PLANK, TRIP_SETS), more(BRICK, TRIP_SETS), more(PASTE, TRIP_SETS * PASTE_PER_SET)],
        BUILDERS,
    );
    return Math.max(FULL_SET_COINS, Math.ceil(trip / TRIP_SETS));
};
const REMAINS = 'Loar remains';
const TOWN = { x: 3490, z: 3290 };
/** Unidentified Tarromin and Rogue's purse share the name: told apart by id, in the order they are worked. */
const HERB = 'Unidentified herb';
const TARROMIN = [203, 253, 95];
/** What the client calls any other grimy herb, Tarromin too; the bank is counted by names. */
const GRIMY = 'Herb';
const tarromin = tally(v => v.state.inventory.filter(i => TARROMIN.includes(i.id)).length);
const grimyTarromin = tally(v => v.state.inventory.filter(i => i.id === TARROMIN[0]).length);
const doses = (re: RegExp) =>
    tally(v => v.state.inventory.reduce((n, i) => n + Number(re.exec(i.name)?.[1] ?? 0) * i.count, 0));
const serum = doses(/^Serum 207 \((\d)\)$/i);
/** Dipped in the sacred flame: one dose cures a man for good. */
const holySerum = doses(/^Serum 207\(p\) \((\d)\)$/i);
/** The doses in the fullest vial: two with a dose each make no pyre logs (mortton_pyre.rs2). A pyre that burnt out leaves one behind. */
const sacredOil = tally(v =>
    Math.max(0, ...v.state.inventory.map(i => Number(/^Sacred oil\((\d)\)$/i.exec(i.name)?.[1] ?? 0))),
);
/** Doses a plain log takes. */
const LOG_DOSES = 2;
const ashes = inv('Ashes');
const logs = inv('Logs');
const remains = inv(REMAINS);
const hammer = inv(HAMMER);
const setsOf = (has: (item: string) => number) =>
    Math.min(has(PLANK), has(BRICK), Math.floor(has(PASTE) / PASTE_PER_SET));
const sets = tally(v => setsOf(i => v.inv(i)));

// ---- the stage ----
export const MOVERS = [
    'brew',
    'razmire-job',
    'razmire-job-serum',
    'shades',
    'shades-count',
    'stray-shade',
    'razmire-remains',
    'razmire-remains-serum',
    'ulsquire-remains',
    'ulsquire-remains-serum',
    'ulsquire-temple',
    'ulsquire-temple-serum',
    'repair',
    'dip-oil',
    'pyre-logs',
    'lay-logs',
    'light-pyre',
    'pyre-burns',
];
/** The journal reads the same before and after the diary unless the Diary is held; the plan starts only after it. */
const noSerumYet = stageIs(ID, 'mortton_not_started', 'mortton_read_diary');
const toJob = stageIs(ID, 'mortton_made_serum');
const hunting = stageIn(ID, 'mortton_kill_shades', 'mortton_killed_4_shades');
const hunted = stageIs(ID, 'mortton_killed_5_shades');
/** The journal tells every kill: read since the last thing done but a look for shades, which kills none, however it ended. */
const readSince: Cond = v => v.journalAge(ID) === 0 || v.last?.phase === 'look-for-shades';
const fighting: Cond = v => inFight(v.state);
const toUlsquire = stageIs(ID, 'mortton_shades_to_razmire');
const askTemple = stageIs(ID, 'mortton_shades_to_ulsquire');
const building = stageIn(ID, 'mortton_ulsquire_temple', 'mortton_rebuild_temple');
/** Razmire trades from here on. */
const shopOpen = any(finished(ID), stageIn(ID, 'mortton_shades_to_razmire', 'mortton_quest_complete'));
const mayRepair = any(finished(ID), stageIn(ID, 'mortton_ulsquire_temple', 'mortton_quest_complete'));
/** From the first look at the altar to the lit pyre. */
const cremating = stageIn(ID, 'mortton_can_light_altar', 'mortton_logs_on_pyre');
const oiled = stageIn(ID, 'mortton_created_sacred_oil', 'mortton_logs_on_pyre');
const logged = stageIn(ID, 'mortton_created_pyre_logs', 'mortton_logs_on_pyre');
const toTell = stageIs(ID, 'mortton_lit_pyre');

const done99: Cond = v => v.level('Crafting') >= 99;
/** Sets still to work into the walls, the quest's reward counted. */
export const setsLeft = (v: PlanView) =>
    Math.max(
        0,
        Math.ceil((MAX_XP - xpOf(v, 'Crafting') - (v.questDone(ID) || untold(v) ? 0 : QUEST_CRAFTING)) / XP_PER_SET),
    );

// ---- places ----
const inTown = inBox(3455, 3530, 3258, 3335, 0);
const RAZMIRE = [3488, 3296, 3] as const;
const ULSQUIRE = [3496, 3290, 3] as const;
const atRazmire = within(3489, 3296, 6, 0);
const razmireUp: Cond = v => nearNpc(v, /^Razmire Keelgan$/);
const ulsquireUp: Cond = v => nearNpc(v, /^Ulsquire Shauncy$/);
const ALTAR = [3503, 3316, 2] as const;
const unlit = nearLoc(/^Fire altar$/);
const flaming = nearLoc(/^Flaming Fire altar$/);
/** One pyre for the whole rite: a second one laid by another player beside it is not ours. */
const PYRE = [3504, 3275] as const;
const atPyre = [3503, 3277, 2] as const;
const PYRE_LOGS_ID = 4094;
const pyreAt = (v: PlanView) => v.state.nearbyLocs.find(l => l.x === PYRE[0] && l.z === PYRE[1]);
const pyreLaid: Cond = v => pyreAt(v)?.id === PYRE_LOGS_ID;
const pyreReady: Cond = v => pyreAt(v)?.options.some(o => /^light$/i.test(o)) ?? false;
const BARE_PYRE_ID = 4093;
const pyreBusy: Cond = v => (pyreAt(v)?.id ?? BARE_PYRE_ID) !== BARE_PYRE_ID;
/** Our own logs are on a pyre; before that whatever lies there is another player's. */
const onPyre = stageIs(ID, 'mortton_logs_on_pyre');
const laidBones: Cond = v => v.lastDone('lay-remains');

// ---- what is due ----
/**
 * Crafting XP this run must have worked for the sanctity the rite takes: the oil 10%, the serum 20%, the light 10% and what
 * drains meanwhile. 120 ticks gave 27%. Summed over the trips: a trip of one set makes 9,500, and 100 ticks drain 1%.
 */
const SANCTIFIED_XP = 15_000;
const WORK_XP = 500;
const sanctified: Cond = v => v.count('worked') * WORK_XP >= SANCTIFIED_XP;
const worked = (r: { code?: string; xpGained: Record<string, number> }) => [
    ...(r.code === 'pool-empty' ? ['pool-empty'] : []),
    ...Array<string>(Math.floor((r.xpGained.Crafting ?? 0) / WORK_XP)).fill('worked'),
];
/** The altar shows, and this run has not worked enough for it, or was refused for want of sanctity. */
const sanctifyDue = all(
    cremating,
    any(unlit, flaming),
    hammer.some,
    not(all(onPyre, any(pyreLaid, pyreReady))), // it burns out in 49 ticks
    any(
        not(sanctified),
        v => v.lastFailed('light-altar', 'dip-oil', 'dip-serum'),
        // the refusal is a box, which reads as an answer
        all(v => v.lastDone('dip-serum'), holySerum.none),
        all(v => v.lastDone('dip-oil'), sacredOil.lt(LOG_DOSES)),
    ),
);
/** The pool ran out since the last sets were bought. A run that knows neither asks the walls, unless none was ever put in. */
const poolEmpty: Cond = v =>
    v.count('pool-empty') + v.count('stocked') === 0
        ? stageIs(ID, 'mortton_ulsquire_temple')(v)
        : v.count('pool-empty') >= v.count('stocked');
const supplyDue = all(shopOpen, mayRepair, hammer.some, sets.none, poolEmpty, v => setsLeft(v) > 0);
/** With no coins left, here or banked, nothing is due any more and the plan runs out of work: the route goes on. */
const buyDue = all(supplyDue, v => v.coins >= setCoins(v));
const hammerDue = all(
    shopOpen,
    hammer.none,
    v => v.coins >= HAMMER_PRICE,
    v => setsLeft(v) > 0 || !v.questDone(ID),
);
const oilDue = all(
    any(toUlsquire, askTemple, building, cremating),
    inv(/^Olive oil/i).none,
    sacredOil.lt(LOG_DOSES),
    '!Pyre logs',
    not(pyreLaid),
    not(pyreReady),
);
/**
 * What a new run would walk to Mort'ton to ask: kept only where it is certain. A plain talk can read wrong: a dose from just
 * before a restart still works, or the talk failed for another reason.
 */
const KEPT = ['razmire-cured', 'razmire-ill', 'table-searched', 'razmire-untreated'];
/** Razmire is cured for good: a holy dose was given, or he answered a plain talk. */
const razmireHoly: Cond = v => v.count('razmire-holy') + v.count('razmire-cured') > 0;
/** The last page a talk to him ends with while he is sick (afflicted.rs2). */
const RAZMIRE_ILL = /^Afflicted\(Razmire\) .*doesn't make any sense at all/;
/** He took a holy dose. That he answered a talk is no proof while a plain dose of ours still works. */
const razmireCured: Cond = v => v.count('razmire-cured') > 0;
/** Tries to give it him before the leg goes on without. */
const CURE_TRIES = 3;
/** This run gave him a plain dose: a talk he answers may be that one's doing. */
const plainGiven: Cond = v =>
    v.runs('razmire-job-serum') + v.runs('razmire-remains-serum') + v.runs('razmire-cure') > 0;
/** Talks that woke him and count as progress, in all: two for each of the twelve trips of TRIP_SETS from Crafting 70 to 99. */
const WAKES_COUNTED = 24;
const razmireSick: Cond = v => v.count('razmire-sick') + v.count('razmire-ill') > 0;
/** The bank may hold some: not looked at yet, or seen there. */
const banked = (v: PlanView, item: ItemSpec) => (v.bank(item) ?? 1) > 0;
/** No Tarromin held, banked or left in the table: no Serum 207 can be made. */
const noTarromin = all(
    tarromin.none,
    v => v.count('table-searched') > 0,
    v => !banked(v, 'Tarromin') && (v.count('herbs-looked') > 0 || !banked(v, GRIMY)),
);
/** The tries are used up and he has none of it: his shop is shut, and what is held may still open it for a new run. */
const razmireUntreated = all(
    any(toTell, finished(ID)),
    not(done99),
    holySerum.some,
    not(razmireHoly),
    v => v.runs('razmire-cure-holy') >= CURE_TRIES,
);
/** An earlier run ended so too: no third one, the shop is given up. */
const untreatedAgain = all(razmireUntreated, v => v.count('razmire-untreated') > 0);
/** The last dose went to Razmire: the temple is worked to the end with Ulsquire never told, his XP made there too. */
const untold = all(toTell, razmireHoly, holySerum.none, serum.none, noTarromin);
/** The first holy dose is Razmire's, before Ulsquire's and before the leg may end: his shop shuts for good without. */
const razmireOwed = all(
    any(toTell, finished(ID)),
    holySerum.some,
    not(razmireCured),
    v => v.runs('razmire-cure-holy') < CURE_TRIES,
);
// ---- Vials for Herblore, in passing at the leg's end (about 45 ticks): Aemad's shelf was bare at nearly every visit ----
/** Fewer are not worth the way. */
const LEAST_VIALS = 9;
const VIALS_ASKED = 'pool-asked';
const VIALS_MISSED = 'pool-missed';
const VIAL_PRICE = RAZMIRE_SHELF.sells['Vial of water']!;
/** What the pool lacks, as the slots and the coins allow. */
const poolLacks = (v: PlanView) =>
    Math.min(VIAL_POOL - owned(v, 'Vial of water') - owned(v, 'Vial'), v.free, Math.floor(v.inv('Coins') / VIAL_PRICE));
/** Only at 99, with the shop open to this account by a cure for good, and the bank's Vials known. Beside him the load is filled up. */
const poolDue = all(
    done99,
    inTown,
    shopOpen,
    razmireHoly,
    not(razmireOwed),
    v => v.level('Herblore') < 99,
    v => v.bank('Vial of water') !== undefined,
    v => v.count(VIALS_ASKED) === 0 && v.count(VIALS_MISSED) < 3,
    v => poolLacks(v) >= (atRazmire(v) && razmireUp(v) ? 1 : LEAST_VIALS),
);
const missedVials = (r: { status: string }) => (r.status === 'done' ? [] : [VIALS_MISSED]);
const vialDue = all(
    shopOpen,
    not(finished(ID)),
    not(razmireHoly),
    serum.lt(2),
    holySerum.none,
    '!Vial of water',
    tarromin.some,
    ashes.some,
);
const generalDue = any(hammerDue, oilDue, all(razmireUp, vialDue));
const shopDue = any(generalDue, buyDue);
/** A dose may be wanted and none is held. */
const serumDue = all(
    serum.none,
    holySerum.none,
    any(
        noSerumYet,
        toJob,
        hunting,
        hunted,
        toUlsquire,
        askTemple,
        building,
        cremating,
        all(toTell, not(untold)),
        // after the quest he may be cured for good already: he is asked first
        all(shopDue, not(razmireHoly), any(not(finished(ID)), razmireSick)),
    ),
);
const hammerBanked: Cond = v => v.inv(HAMMER) === 0 && (v.bank(HAMMER) ?? 0) > 0;
const hammerCoins = (v: PlanView) => (v.inv(HAMMER) > 0 || hammerBanked(v) ? 0 : HAMMER_PRICE);
/** For all that is left: the hammer if it is gone, the sets, and the oil and vials. The rest stays banked for later legs. */
export const coinsWanted = (v: PlanView) =>
    Math.min(MORTTON_COINS, hammerCoins(v) + setsLeft(v) * setCoins(v) + SMALL_COINS);
const coinsDue: Cond = v =>
    v.coins < hammerCoins(v) + Math.min(Math.max(TRIP_COINS, TRIP_SETS * setCoins(v)), setsLeft(v) * setCoins(v)) &&
    (v.inv(HAMMER) === 0 || supplyDue(v)) &&
    banked(v, 'Coins');
// ---- Ashes of the bot's own fires, for an account with none: they lie 100 ticks, from 100-200 ticks after the light ----
/** Two serums' Ashes, and a log kept for the pyre. */
const FIRE_LOGS = 3;
const BURN = 'burn-for-ashes';
const litTile = (v: PlanView, at: string) => `lit-${v.runs(BURN)}-${at}`;
const thisFire = (v: PlanView, what: 'lit' | 'picked' | 'burnt-out') => `${what}-${v.runs(BURN)}`;
/** Fires of the last burn whose Ashes are still to come or lie. */
const fires = (v: PlanView) =>
    v.count(thisFire(v, 'burnt-out')) > 0 ? 0 : v.count(thisFire(v, 'lit')) - v.count(thisFire(v, 'picked'));
const ownAshes = (v: PlanView) =>
    v.state.groundItems.filter(
        g => g.name === 'Ashes' && v.count(litTile(v, `${g.x},${g.z}`)) > 0 && mayTake(v.state, g),
    );
/** A Tinderbox, and Logs to burn beside the pyre's or an axe for them. */
const canBurn = (tinderbox: number, held: number, axes: number) => tinderbox > 0 && (axes > 0 || held >= 2);
const burnsHere: Cond = v => canBurn(v.inv('Tinderbox'), v.inv('Logs'), v.held(AXE));
const total = (v: PlanView, item: ItemSpec, unread: number) => v.inv(item) + (v.bank(item) ?? unread);
/** The bank counted in; `unread` is what a bank not seen yet is taken to hold of each. */
const burnsWithBank = (v: PlanView, unread: number) =>
    canBurn(total(v, 'Tinderbox', unread), total(v, 'Logs', unread), v.held(AXE) + (v.bank(AXE) ?? unread));
const ashesDue = all(
    serumDue,
    ashes.none,
    v => fires(v) <= 0,
    v => !banked(v, 'Ashes'),
);

const FOOD = [...FOODS];
const remainsDue = any(
    all(hunted, remains.lt(5)),
    all(any(toUlsquire, askTemple, building, cremating), remains.none, not(pyreReady)),
);
/** The fights want food in the pack (tasks/combat): some fetched once the last is eaten. */
const foodDue = all(any(hunting, remainsDue), v => v.inv(PLAIN_FOOD) === 0 && banked(v, PLAIN_FOOD));

/** The table is spent: only a banked Tarromin makes another serum. */
const tarrominDue = all(serumDue, tarromin.none, v => v.count('table-searched') > 0, not(noTarromin));
/** A death in the rite took what lights the altar, or what the pyre logs are made of. */
const riteDue = all(
    cremating,
    any(
        all('!Tinderbox', v => banked(v, 'Tinderbox')),
        all(
            not(onPyre),
            logs.none,
            '!Pyre logs',
            v => v.held(AXE) === 0,
            v => ['Logs', AXE].some(i => banked(v, i)),
        ),
    ),
);
/** Razmire's shop is open for good and the quest done, or given up at its last word: only coins are needed any more. */
const settled = any(untold, all(finished(ID), any(razmireHoly, holySerum.some)));

/** The table's Tarromin went with a death and none is banked: no Serum 207 can be made again, whatever else the bank holds. */
const serumLost = all(serumDue, noTarromin);

const kitDue = all(
    not(serumLost),
    not(all(finished(ID), v => setsLeft(v) === 0)),
    any(
        coinsDue,
        hammerBanked,
        foodDue,
        tarrominDue,
        riteDue,
        all(serumDue, ashes.none, v => banked(v, 'Ashes')),
        all(ashesDue, not(burnsHere), v => burnsWithBank(v, 1)),
    ),
    v => v.runs('kit') < 4,
);

/** Razmire was found sick for good, by this run or an earlier one, and all he sold is used up: no walk there helps. */
const stranded = all(
    finished(ID),
    not(razmireHoly),
    serum.none,
    holySerum.none,
    sets.none,
    v => v.count('pool-empty') >= v.count('stocked'),
    v => setsLeft(v) > 0,
    razmireSick,
    noTarromin,
);
/**
 * Read as cured for good, he did not answer when asked twice in a row (`dead-end` runs between the two), and no dose is held
 * to try.
 */
const unanswered = all(
    shopDue,
    razmireHoly,
    v => v.count('razmire-silent') > 0,
    v => v.lastFailed('razmire-wake') || v.lastDone('dead-end'),
    not(razmireUp),
    serum.none,
    holySerum.none,
);
const ashesLost = all(ashesDue, not(burnsHere), not(kitDue));
/** What the next buy takes: a set, and the hammer first. */
const nextBuy = (v: PlanView) => hammerCoins(v) + setCoins(v);
/** Nothing to work with and no coins, here or banked, to buy it. */
const broke = all(
    any(hammer.none, all(sets.none, poolEmpty)),
    v => setsLeft(v) > 0 && v.coins < nextBuy(v) && !banked(v, 'Coins'),
);
/**
 * Waits at an empty shelf, and as many more for each time it had a set. Then the plan ends `shelves-empty`: the route has the
 * longer waits, logged out (lib/restock.ts), and once those are used up the glass leg finishes Crafting.
 */
export const SHELF_WAITS = 3;
/**
 * Razmire's and Ulsquire's cures of a plain dose end with a logout: it takes a dose for each the next visit asks. After the
 * quest only Razmire is asked.
 */
export const mayLogOut = any(razmireHoly, holySerum.some, v => serum.ge(v.questDone(ID) ? 1 : 2)(v));
/** Where a logout would cost the last cure: nobody else waits for the shelf, and the leg is given up after these. */
const SHELF_WAITS_KEPT_IN = 10;
/** While the route may wait logged out, one look more is enough. */
const shelfWaits = (v: PlanView) => {
    if (!mayLogOut(v)) return SHELF_WAITS_KEPT_IN;
    return v.waitsOut ? 1 : SHELF_WAITS;
};
const shopTried = (...names: string[]): Cond =>
    any(
        v => v.lastDone(...names),
        v => v.lastFailed(...names),
    );
/** Asked once more after the last wait, and still no set. */
const shelfGivenUp = all(
    v => v.runs('restock') >= shelfWaits(v) * (1 + v.count('stocked')),
    shopTried('supplies', 'shelf-end'),
);
/** Razmire's shelf had no hammer or no whole set, each time it was asked. */
const shelvesEmpty = any(
    all(hammerDue, shopTried('general-store', 'restock-hammer')),
    all(buyDue, shopTried('supplies', 'restock', 'shelf-end')),
);
/** The ends for a real cause, after which the glass leg finishes Crafting. */
export const MORTTON_DEAD_ENDS = {
    'no-serum': any(serumLost, ashesLost, stranded, unanswered),
    'no-coins': broke,
    'shelves-empty': shelvesEmpty,
    'razmire-untreated': untreatedAgain,
};

const topUp = (name: string, count: number) => ({
    item: name,
    count,
    upTo: true,
    fillTo: { items: [name], count },
});
/** What the quest leaves over. */
const SPENT = [
    HERB,
    'Vial',
    'Tarromin',
    'Logs',
    'Ashes',
    'Tinderbox',
    exact('Steel axe', 'the one fm-wc-99 bought, left over'),
    REMAINS,
    'Olive oil(3)',
    ...[3, 2, 1].map(n => `Sacred oil(${n})`),
    // dropped, so never the Sharks
    SWORDFISH,
];
const heldOf = (v: PlanView, names: string[]) => names.filter(i => v.inv(i) > 0);
/** The last Tinderbox is kept: Eadgar's Ruse asks for one. */
const spentHeld = (v: PlanView) => heldOf(v, SPENT).filter(i => i !== 'Tinderbox' || (v.bank('Tinderbox') ?? 0) > 0);
/** What Nature Spirit leaves in the pack; the Silver sickle(b) and the Druid pouch are for later legs. */
const LEFTOVERS = [
    ...exact(['Meat pie', 'Half a meat pie', 'Apple pie', 'Half an apple pie'], "what is left of Drezel's"),
    'Pie dish',
    'Rotten food',
    'Mirror',
    'Washing bowl',
    'Sickle mould',
];
/** Fish the shade fights keep when the pack is short of room. */
const FISH_KEPT = 2;
/** Fish in the way: the table gives three things beside the Vial, combat leaves remains lying at a full pack, a set takes two slots. */
const surplusFish = (v: PlanView) => {
    const wanted =
        noSerumYet(v) && tarromin.none(v)
            ? 4
            : hunting(v)
              ? 5 - remains(v)
              : buyDue(v)
                ? 2 * Math.min(TRIP_SETS, setsLeft(v)) + 1
                : 0;
    return Math.min(wanted - v.free, v.inv(SWORDFISH) - FISH_KEPT);
};
const dropAll = (v: PlanView, names: string[]) => ({
    drop: names.map(i => ({ item: exactName(i).source, count: v.inv(i) })),
});
const QUEST_KIT = [
    topUp('Ashes', 2),
    // For a death that lost the serum: the table gives its Tarromin once.
    topUp('Tarromin', 1),
    { item: GRIMY, ids: [TARROMIN[0]!], count: 1, upTo: true },
    topUp('Tinderbox', 1),
    topUp('Logs', FIRE_LOGS),
    AXE,
    { fill: PLAIN_FOOD, count: 4 },
];
const CANIFIS = place('bank:canifis-bank').area(3);
const KEEP = [
    'Coins',
    'Ashes',
    'Logs',
    'Tinderbox',
    AXE,
    ...tiers(PLAIN_FOOD),
    'Vial',
    'Vial of water',
    HERB,
    'Tarromin',
    'Tarromin potion (unf)',
    'Olive oil(3)',
    'Sacred oil(3)',
    'Sacred oil(2)',
    'Pyre logs',
    REMAINS,
    HAMMER,
    PLANK,
    BRICK,
    PASTE,
    // for later legs
    'Silver sickle(b)',
    'Druid pouch',
    'Diary',
    ...[4, 3, 2, 1].flatMap(n => [`Serum 207 (${n})`, `Serum 207(p) (${n})`]),
];

/**
 * Tries in a row of a cure or a talk with either man: another player's talk, a cut-off, or no way to him where he has wandered.
 * After each failure `cure-again` waits: a step that failed is passed over for a turn, in which nothing else may be due.
 */
const MAN_TRIES = 6;
const MAN_STEPS: string[] = ['razmire-cure-holy', 'razmire-cure'];
/** Cures `man` with the best dose held, and answers with `ch`: a plain talk while he is cured. */
const cured = (name: string, man: 'Razmire' | 'Ulsquire', when: Cond, ch: string[]) => {
    const [up, sick, spot, well] =
        man === 'Razmire'
            ? [razmireUp, 'Afflicted(Razmire)', RAZMIRE, 'Razmire Keelgan']
            : [ulsquireUp, 'Afflicted(Ulsquire)', ULSQUIRE, 'Ulsquire Shauncy'];
    MAN_STEPS.push(name, `${name}-holy`, `${name}-serum`);
    return [
        talk(name, who(well, spot), all(when, up), { ch, skip: MAN_TRIES }),
        // Only the holy serum cures for good: the first dose is for Razmire, whose shop is asked for to the end and after.
        give(
            `${name}-holy`,
            sick,
            '^Serum 207\\(p\\)',
            spot,
            all(when, not(up), man === 'Razmire' ? holySerum.some : all(holySerum.some, not(razmireOwed))),
            { ch, skip: MAN_TRIES },
        ),
        give(`${name}-serum`, sick, '^Serum 207 \\(', spot, all(when, not(up), serum.some), { ch, skip: MAN_TRIES }),
    ];
};
/** All the ground the town's twenty-odd shadows roam: they walk 30 tiles from where they rise. */
const SHADES = [3492, 3295, 45] as const;
const STREETS = [
    { x: 3490, z: 3284 },
    { x: 3503, z: 3299 },
    { x: 3480, z: 3303 },
];
const shadeSeen: Cond = v => nearNpc(v, /^Loar Sha(dow|de)$/);
/** Shades hit for little at Defence 80: the few fish are for bad luck. */
const SHADE_FIGHT = {
    skill: 'Strength' as const,
    allowMaxed: true,
    food: FOOD,
    eatBelow: 0.4,
    respawnWaitTicks: 20,
};
const THANKS = '^Ok,? thanks';

export default questSteps(ID, {
    name: 'mortton-temple',
    spells: false, // on foot until a cast here has been played (conductor/docs/plans.md)
    description:
        "Shades of Mort'ton to done, then Crafting to 99 on its temple with the Flamtaer hammer, the materials bought from Razmire.",
    requires: {
        [`Crafting ${TEMPLE_MIN_CRAFTING}+`]: v => v.level('Crafting') >= TEMPLE_MIN_CRAFTING,
        'Herblore 15+ (Serum 207)': v => v.level('Herblore') >= 15,
        "Herbi Flax's diary read (plans/serum-diary.ts)": v => v.quest(ID) !== 'none',
    },
    // setsLeft counts the quest's reward, so the quest is done before 99 unless Crafting was trained some other way.
    until: all(done99, not(razmireOwed), not(poolDue)),
    deadEnds: MORTTON_DEAD_ENDS,
    mayLogOut,
    keptCounts: KEPT,
    fails: { skip: 4 },
    // A shelf others emptied is asked again every 100 ticks, ten times: a look and a wait each, and what ends it.
    maxIdlePhases: 24,
    dialog: true,
    progress: v =>
        [
            v.quest(ID),
            Math.floor(xpOf(v, 'Crafting') / 5_000),
            v.inv(HAMMER),
            sets(v),
            serum(v),
            holySerum(v),
            tarromin(v),
            remains(v),
            v.inv(/oil\(/i),
            v.inv('Pyre logs'),
            // Asked once and found so: a failure that tells something. Taken for an idle one it hides the dead end behind it (lib/plan/rails.ts).
            Number(razmireSick(v)),
            v.count('razmire-silent'),
            Number(untreatedAgain(v)),
            // undone by another player each time: asked again, till eight in a row changed nothing else (rails.ts) or, with
            // failed talks between, these are used up
            Math.min(WAKES_COUNTED, v.count('razmire-woken')),
            // a talk that woke him and was undone by another player ends the errand for Vials, not the plan
            v.count(VIALS_MISSED),
            Math.min(1, v.count('table-searched')),
        ].join('|'),
    steps: [
        // First: at 99 nothing else of the leg is due any more.
        go('pool-walk', [RAZMIRE[0], RAZMIRE[1]], [poolDue, not(atRazmire)], { tol: 1, retry: 4, counts: missedVials }),
        raw(c =>
            phase(
                shop,
                v => ({
                    npc: RAZMIRE_SHELF.npc,
                    trade: RAZMIRE_SHELF.trade!,
                    buy: [
                        {
                            item: 'Vial of water',
                            count: Math.max(1, poolLacks(v)),
                            minCount: 0,
                            maxUnitPrice: VIAL_PRICE,
                        },
                    ],
                    patience: 0,
                }),
                {
                    name: 'pool-vials',
                    when: v => c.stage.every(x => x(v)) && poolDue(v) && razmireUp(v),
                    counts: r => [r.status === 'done' ? VIALS_ASKED : VIALS_MISSED],
                    onFail: 'retry',
                    maxFails: 4,
                },
            ),
        ),
        talk('pool-wake', who('Afflicted(Razmire)', RAZMIRE), poolDue, {
            ch: [THANKS],
            retry: 4,
            counts: () => [VIALS_MISSED], // done or not: others may turn him again
        }),
        // The first time no dead end, after which the glass leg would finish Crafting: a new run has its own tries.
        task('razmire-untreated', wait, { ticks: 1, orFail: true }, [razmireUntreated, not(untreatedAgain)], {
            once: true,
            counts: () => ['razmire-untreated'],
        }),
        task('untreated-again', wait, { ticks: 1 }, untreatedAgain),
        // Reads what he answered the talk before it: `counts` sees the state a phase starts from.
        task('stranded', wait, { ticks: 1 }, stranded, {
            counts: (_, v) => (v.said(RAZMIRE_ILL, 500) ? ['razmire-ill'] : []),
        }),
        // The bot goes on trying to light it by itself, and the quest moves when the pyre has burnt.
        task('pyre-burns', wait, { ticks: 20 }, [v => v.lastDone('light-pyre'), pyreReady], { until: not(pyreReady) }),
        task('journal-read', journal, { quest: ID }, [started(ID), stageStale(ID, MOVERS)], { retry: 3 }),
        raw(c =>
            phase(items, v => dropAll(v, heldOf(v, LEFTOVERS)), {
                name: 'drop-leftovers',
                when: v => c.stage.every(x => x(v)) && heldOf(v, LEFTOVERS).length > 0,
            }),
        ),
        // Clean it has a name of its own, which the kit keeps.
        task('clean-tarromin', herblore, { mode: 'clean', herbs: ['tarromin'] }, [kitDue, grimyTarromin.some]),
        // A death comes back in Lumbridge, west of the Salve: past the gates Priest in Peril opened, which `bank` does not know of.
        go('to-canifis', [3510, 3480], [kitDue, v => v.x < 3440], { tol: 4, retry: 3, p: { met: MET } }),
        // Before the walk over the swamp: the coins and Ashes come from the bank.
        raw(c =>
            phase(
                bankTask,
                v => ({
                    area: CANIFIS,
                    depositAllExcept: KEEP,
                    withdraw: [
                        topUp('Coins', coinsWanted(v)),
                        ...(hammerBanked(v) ? [topUp(HAMMER, 1)] : []),
                        ...(settled(v) ? [] : QUEST_KIT),
                    ],
                }),
                {
                    name: 'kit',
                    // for the lint, which does not read withdrawals made at run time
                    obtains: ['Coins', 'Tinderbox'],
                    when: v => c.stage.every(x => x(v)) && kitDue(v),
                    optionalItems: ['Coins', 'Ashes', 'Tarromin', GRIMY, 'Tinderbox', 'Logs'],
                    counts: r => (r.status === 'done' ? ['herbs-looked'] : []),
                    onFail: 'continue',
                    maxFails: 4,
                },
            ),
        ),
        go('to-mortton', [TOWN.x, TOWN.z], not(inTown), { tol: 4, retry: 3, p: { met: MET } }),
        raw(c => [
            phase(items, v => ({ drop: [{ item: exactName(SWORDFISH).source, count: surplusFish(v) }] }), {
                name: 'drop-fish',
                when: v => c.stage.every(x => x(v)) && surplusFish(v) > 0,
            }),
        ]),
        // Rogue's purse, once the Tarromin beside it is cleaned; after the quest all that takes a set's slots.
        drop('drop-purse', [HERB], [HERB, grimyTarromin.none]),
        raw(c =>
            phase(items, v => dropAll(v, spentHeld(v)), {
                name: 'shed',
                when: v => c.stage.every(x => x(v)) && settled(v) && spentHeld(v).length > 0,
            }),
        ),

        // Sanctity is lost with a logout, the walls are not, and others may have built them.
        task('sanctify', temple, { ticks: 200 }, [sanctifyDue, any(sets.some, not(poolEmpty))], { counts: worked }),
        // ---- the rite, first while the altar shows (its flame and the pyre last 99 and 49 ticks) ----
        op('light-pyre', 'Funeral Pyre', 'Light', atPyre, [onPyre, pyreReady, 'Tinderbox'], { on: PYRE, skip: 6 }),
        use('lay-remains', REMAINS, 'Funeral Pyre', atPyre, [onPyre, pyreLaid, remains.some, not(laidBones)], {
            on: PYRE,
        }),
        // Another player's, gone within 49 ticks of each step.
        task('pyre-taken', wait, { ticks: 60 }, [logged, pyreBusy, any('Pyre logs', laidBones)], {
            until: any(not(pyreBusy), all(onPyre, pyreReady)),
        }),
        use('dip-oil', /^Olive oil/, 'Flaming Fire altar', ALTAR, [
            cremating,
            flaming,
            not(sanctifyDue),
            inv(/^Olive oil/i).some,
            sacredOil.lt(LOG_DOSES),
            '!Pyre logs',
        ]),
        use('dip-serum', /^Serum 207 \(/, 'Flaming Fire altar', ALTAR, [
            flaming,
            serum.some,
            holySerum.none,
            not(sanctifyDue),
            // below its stage, or short of sanctity, the altar only answers with a box
            any(
                cremating,
                all(finished(ID), sanctified, v => !v.lastDone('dip-serum')),
            ),
        ]),
        op(
            'light-altar',
            'Fire altar',
            'Light',
            ALTAR,
            [
                unlit,
                'Tinderbox',
                not(sanctifyDue),
                any(
                    all(cremating, inv(/^Olive oil/i).some, sacredOil.lt(LOG_DOSES), '!Pyre logs'),
                    all(any(oiled, all(finished(ID), sanctified)), serum.some, holySerum.none, not(razmireHoly)),
                ),
            ],
            { expect: 'light the temple fire', skip: 6 },
        ),
        raw(c =>
            phase(
                items,
                v => ({
                    combine: {
                        use: exactName(`Sacred oil(${sacredOil(v)})`).source,
                        on: '^Logs$',
                        product: '^Pyre logs$',
                    },
                }),
                {
                    name: 'pyre-logs',
                    when: v =>
                        c.stage.every(x => x(v)) &&
                        oiled(v) &&
                        sacredOil(v) >= LOG_DOSES &&
                        logs(v) > 0 &&
                        v.inv('Pyre logs') === 0,
                    onFail: 'continue',
                    maxFails: 4,
                },
            ),
        ),
        use('lay-logs', 'Pyre logs', 'Funeral Pyre', atPyre, [logged, 'Pyre logs', remains.some], { on: PYRE }),
        ...cured('ulsquire-end', 'Ulsquire', toTell, []),

        // ---- Serum 207: its fires first, they burn while the rest is fetched ----
        op(
            'chop-fire-logs',
            'Dead tree',
            'Chop down',
            [3490, 3295, 5],
            [ashesDue, 'Tinderbox', logs.lt(FIRE_LOGS), v => v.held(AXE) > 0],
            { expect: 'you get some logs' },
        ),
        raw(c =>
            phase(
                firemaking,
                v => ({ logs: 'Logs', area: { ...TOWN, radius: 10 }, count: Math.min(FIRE_LOGS, v.inv('Logs')) - 1 }),
                {
                    name: BURN,
                    when: v => c.stage.every(x => x(v)) && ashesDue(v) && v.inv('Tinderbox') > 0 && v.inv('Logs') >= 2,
                    counts: (r, v) =>
                        ((r.diagnostics?.litTiles as string[] | undefined) ?? []).flatMap(t => [
                            thisFire(v, 'lit'),
                            litTile(v, t),
                        ]),
                    maxFails: 4,
                    onFail: 'continue',
                },
            ),
        ),
        raw(c =>
            phase(
                pickup,
                v => ({
                    area: { ...TOWN, radius: 12 },
                    items: [
                        {
                            item: 'Ashes',
                            tiles: ownAshes(v).map(({ x, z }) => ({ x, z })),
                            count: v.inv('Ashes') + 1,
                        },
                    ],
                    maxWaitTicks: 1,
                }),
                {
                    name: 'pick-ashes',
                    when: v => c.stage.every(x => x(v)) && fires(v) > 0 && ownAshes(v).length > 0,
                    counts: (r, v) => (r.status === 'done' ? [thisFire(v, 'picked')] : []),
                    onFail: 'continue',
                    maxFails: 4,
                },
            ),
        ),
        task('fill-vial', fill, { container: 'Vial', area: { x: 3495, z: 3288, radius: 6 } }, [
            serumDue,
            not(serumLost),
            'Vial',
            '!Vial of water',
        ]),
        task(
            'vial',
            pickup,
            { area: { x: 3481, z: 3279, radius: 4 }, items: [{ item: 'Vial', tiles: [{ x: 3481, z: 3279 }] }] },
            [serumDue, not(serumLost), '!Vial', '!Vial of water', '!Tarromin potion (unf)'],
        ),
        search('table', 'Smashed table', [3481, 3278, 1], [serumDue, tarromin.none, not(serumLost)], {
            retry: 2,
            counts: (r, v) =>
                r.status === 'done' || v.said(/^You search the table but find nothing/i, 20) ? ['table-searched'] : [],
        }),
        // A take that failed: again, until the Ashes are gone.
        task('ashes-again', wait, { ticks: 40 }, [serumDue, v => fires(v) > 0, v => v.lastFailed('pick-ashes')]),
        // Both fires' Ashes; someone else may take them, and the wait's end says so.
        raw(c =>
            phase(
                wait,
                { ticks: 320, orFail: true },
                {
                    name: 'await-ashes',
                    when: v => c.stage.every(x => x(v)) && serumDue(v) && fires(v) > 0,
                    until: v => ownAshes(v).length > 0,
                    counts: (r, v) => (r.status === 'failed' ? [thisFire(v, 'burnt-out')] : []),
                    maxFails: 4,
                    onFail: 'continue',
                },
            ),
        ),
        task('brew', herblore, { mode: 'all', herbs: ['tarromin'], pairs: [{ unf: 'Tarromin', secondary: 'Ashes' }] }, [
            serumDue,
            tarromin.some,
            ashes.some,
            any('Vial of water', 'Tarromin potion (unf)'),
        ]),

        // ---- the five shades ----
        fight('shades', 'Loar Shadow', SHADES, [hunting, remains.lt(5), shadeSeen], {
            skip: 4,
            p: { loot: [REMAINS], ...SHADE_FIGHT },
            pray: true,
            until: remains.ge(5),
        }),
        // A stray one may be on the bot when the last falls, and no journal is read in a fight: a count now would start the
        // next. Each run ends by itself: one that is not dead by then, or hits a bot with no food, is walked away from.
        // A third run in a row that fails ends the plan.
        task('stray-shade', disengage, {}, [hunting, remains.ge(5), not(readSince), fighting], { skip: 3 }),
        fight('shades-count', 'Loar Shadow', SHADES, [hunting, remains.ge(5), readSince, shadeSeen], {
            skip: 4,
            p: { ...SHADE_FIGHT, kills: 1 },
            pray: true,
        }),
        fight('shade-again', 'Loar Shadow', SHADES, [remainsDue, shadeSeen], {
            skip: 4,
            p: { loot: [REMAINS], ...SHADE_FIGHT, kills: 1 },
            pray: true,
        }),
        // None in view, or none that could be fought: on to the next street.
        raw(c =>
            phase(travel, v => ({ to: STREETS[v.runs('look-for-shades') % STREETS.length]!, tolerance: 3 }), {
                name: 'look-for-shades',
                when: v => c.stage.every(x => x(v)) && (hunting(v) || remainsDue(v)),
                maxFails: 6,
                onFail: 'continue',
            }),
        ),

        // ---- Razmire ----
        ...cured('razmire-job', 'Razmire', toJob, ['shadow creatures', "Yes, I'll dispatch"]),
        ...cured('razmire-remains', 'Razmire', all(hunted, remains.ge(5)), [THANKS]),
        // ---- a log for the pyre, by Razmire's house and before the sets fill the pack ----
        op(
            'chop-log',
            'Dead tree',
            'Chop down',
            [3490, 3295, 5],
            [any(building, cremating), logs.none, '!Pyre logs', v => v.held(AXE) > 0, not(pyreLaid), not(pyreReady)],
            { expect: 'you get some logs' },
        ),

        go('to-razmire', [RAZMIRE[0], RAZMIRE[1]], [shopDue, not(atRazmire)], { tol: 1, retry: 3 }),
        task(
            'general-store',
            shop,
            {
                npc: 'Razmire Keelgan',
                trade: '^Trade-General-Store$',
                buy: [{ item: HAMMER, count: 1, maxUnitPrice: 15_000 }],
            },
            [razmireUp, hammerDue, v => !v.lastFailed('general-store')],
            { skip: 12 }, // over the ten times maxIdlePhases allows
        ),
        // Three on the shelf, one back in 10 ticks.
        task('restock-hammer', wait, { ticks: 30 }, [razmireUp, hammerDue]),
        task(
            'buy-oil',
            shop,
            {
                npc: 'Razmire Keelgan',
                trade: '^Trade-General-Store$',
                buy: [{ item: 'Olive oil(3)', count: 1, maxUnitPrice: 50 }],
            },
            [razmireUp, oilDue],
        ),
        task(
            'buy-vial',
            shop,
            { npc: 'Razmire Keelgan', trade: '^Trade-General-Store$', buy: [{ item: 'Vial of water', count: 1 }] },
            [razmireUp, vialDue],
        ),
        raw(c => {
            const due = all(...c.stage, razmireUp, buyDue);
            return [
                // the dead end is asked once the plan stands still
                phase(wait, { ticks: 1 }, { name: 'shelf-end', when: v => due(v) && shelfGivenUp(v) }),
                phase(
                    shop,
                    v => {
                        const n = tripSets(v);
                        const dear = n <= dearSets(v);
                        const short = (item: string, count: number, maxUnitPrice: number) =>
                            v.inv(item) >= count
                                ? []
                                : [{ item, count: count - v.inv(item), minCount: 0, ...(!dear && { maxUnitPrice }) }];
                        return {
                            npc: 'Razmire Keelgan',
                            trade: '^Trade-Builders-Store$',
                            buy: [
                                ...short(PLANK, n, MAX_PLANK_PRICE),
                                ...short(BRICK, n, MAX_BRICK_PRICE),
                                ...short(PASTE, n * PASTE_PER_SET, MAX_PASTE_PRICE),
                            ],
                        };
                    },
                    {
                        name: 'supplies',
                        when: v => due(v) && !v.lastDone('supplies') && !v.lastFailed('supplies'),
                        onFail: 'continue',
                        maxFails: 10,
                        counts: (r, v) => (setsOf(i => v.inv(i) + (r.inventoryDelta[i] ?? 0)) > 0 ? ['stocked'] : []),
                    },
                ),
                // The shelf held no whole set, or only at a price the later legs' coins do not allow: others bought it empty. One of each comes back in 10 ticks.
                phase(
                    wait,
                    { ticks: 100 },
                    { name: 'restock', when: v => due(v) && (v.lastDone('supplies') || v.lastFailed('supplies')) },
                ),
            ];
        }),
        // Cured for good he answers a plain talk; a new run finds out by asking, once.
        raw(c => ({
            ...talk('razmire-wake', who('Afflicted(Razmire)', RAZMIRE), { ch: [THANKS], skip: true })(c)[0]!,
            when: v =>
                shopDue(v) &&
                !razmireUp(v) &&
                !razmireOwed(v) &&
                !unanswered(v) &&
                (razmireHoly(v) ||
                    (holySerum(v) === 0 && !razmireSick(v) && (toTell(v) || oiled(v) || v.questDone(ID)))),
            counts: (r, v) =>
                r.status === 'done'
                    ? ['razmire-woken', ...(plainGiven(v) ? [] : ['razmire-holy'])]
                    : ['razmire-sick', ...(razmireHoly(v) && v.lastDone('dead-end') ? ['razmire-silent'] : [])],
        })),
        raw(c => ({
            // well through another player's dose he takes ours all the same
            ...give(
                'razmire-cure-holy',
                /^(Afflicted\(Razmire\)|Razmire Keelgan)$/,
                '^Serum 207\\(p\\)',
                RAZMIRE,
                undefined,
                {
                    ch: [THANKS],
                    skip: MAN_TRIES,
                },
            )(c)[0]!,
            when: razmireOwed,
            // cut off after the dose went in, he is cured all the same
            counts: r => (r.status === 'done' || doseGiven(r, 'Serum 207(p)') ? ['razmire-cured'] : []),
        })),
        give(
            'razmire-cure',
            'Afflicted(Razmire)',
            '^Serum 207 \\(',
            RAZMIRE,
            [shopDue, not(razmireUp), holySerum.none, serum.some],
            { ch: [THANKS], skip: MAN_TRIES },
        ),

        // ---- Ulsquire ----
        ...cured('ulsquire-remains', 'Ulsquire', all(toUlsquire, remains.some), []),
        ...cured('ulsquire-temple', 'Ulsquire', askTemple, ['about that temple', THANKS]),

        // ---- the walls ----
        raw(c =>
            phase(
                temple,
                {},
                {
                    name: 'repair',
                    when: v =>
                        c.stage.every(s => s(v)) &&
                        mayRepair(v) &&
                        v.inv(HAMMER) > 0 &&
                        !done99(v) &&
                        (sets(v) > 0 || !poolEmpty(v)),
                    // the altar shows and the rite has not been done
                    until: v =>
                        !v.questDone(ID) &&
                        (unlit(v) || flaming(v)) &&
                        (cremating(v) || v.said(/allowed to light the holy fire altar/i, 5)),
                    counts: worked,
                    maxFails: 4,
                    onFail: 'continue',
                },
            ),
        ),
        // The journal cannot be read in a fight or under an open box: a stray shade is killed by the bot hitting back.
        task('interrupted', wait, { ticks: 5 }, [started(ID), v => inFight(v.state) || v.state.modalOpen]),
        // He wanders on meanwhile, or the other player is done with him.
        task('cure-again', wait, { ticks: 5 }, v => v.lastFailed(...MAN_STEPS)),
        // A dead end (`deadEnds`); and after a failed wake, a turn before Razmire is asked a second time.
        task(
            'dead-end',
            wait,
            { ticks: 1 },
            any(MORTTON_DEAD_ENDS['no-serum'], broke, v => v.lastFailed('razmire-wake')),
        ),
    ],
});

/** Sets to buy: what is left, a trip's worth, what the coins and the free slots take (the paste is one stack). */
export function tripSets(v: PlanView): number {
    const slots = v.free + v.inv(PLANK) + v.inv(BRICK) - (v.inv(PASTE) > 0 ? 0 : 1);
    const afforded = setCoins(v) > FULL_SET_COINS ? dearSets(v) : TRIP_SETS;
    return Math.max(
        1,
        Math.min(TRIP_SETS, setsLeft(v), Math.floor(slots / 2), Math.floor(v.coins / setCoins(v)), afforded),
    );
}
