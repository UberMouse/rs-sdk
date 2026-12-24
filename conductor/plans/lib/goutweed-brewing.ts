// What the goutweed herb loop brews: the potions, what of them the banked herbs and secondaries make, the XP that is worth,
// and the next batch with what it lacks.
import { exact } from '@conductor/lib/intents';
import type { PlanView } from '@conductor/lib/plan';
import { STRENGTH_KWUARM } from '@conductor/lib/slayer/potions';
import { xpForLevel } from '@conductor/lib/xp';
import { banked, DIARY, diaryRead, owned, xpOf } from '@conductor/plans/lib/ironman';
import { HERBS } from '@conductor/tasks/herblore';
import {
    BATCH,
    TRADE_LAW,
    ardougne,
    canBuyVials,
    dry,
    jatixVials,
    noNewts,
    noPestle,
    ownVials,
    poolGoesRound,
    razmireOpen,
    shopsBare,
    vials,
    vialsHad,
    vialsLast,
    vialsWanted,
} from '@conductor/plans/lib/goutweed-shops';

export const WINE = 'Wine of zamorak';

/** A potion: the herb (as `herblore` pairs name it), its banked leaf, secondary, level and XP (brew_potion.struct x25). */
interface Potion {
    herb: string;
    leaf: string;
    secondary: 'newt' | 'snape' | 'scale' | 'chocolate' | 'berries' | 'roots' | 'ashes' | 'horn' | 'wine';
    level: number;
    xp: number;
}
export const SUPER_DEFENCE_XP = 3750;

/** Each secondary's potions, best first. */
export const POTIONS: readonly Potion[] = [
    { herb: 'avantoe', leaf: 'Avantoe', secondary: 'snape', level: 50, xp: 2812 },
    { herb: 'ranarr', leaf: 'Ranarr weed', secondary: 'snape', level: 38, xp: 2187 },
    { herb: 'lantadyme', leaf: 'Lantadyme', secondary: 'scale', level: 69, xp: 3937 },
    { herb: 'kwuarm', leaf: 'Kwuarm', secondary: 'scale', level: 60, xp: 3437 },
    { herb: 'irit', leaf: 'Irit leaf', secondary: 'newt', level: 45, xp: 2500 },
    { herb: 'guam', leaf: 'Guam leaf', secondary: 'newt', level: 3, xp: 625 },
    { herb: 'harralander', leaf: 'Harralander', secondary: 'chocolate', level: 26, xp: 1687 },
    { herb: 'cadantine', leaf: 'Cadantine', secondary: 'berries', level: 66, xp: SUPER_DEFENCE_XP },
    { herb: 'tarromin', leaf: 'Tarromin', secondary: 'roots', level: 12, xp: 1250 },
    { herb: 'tarromin', leaf: 'Tarromin', secondary: 'ashes', level: 15, xp: 1250 },
    { herb: 'marrentill', leaf: 'Marrentill', secondary: 'horn', level: 5, xp: 937 },
    { herb: 'dwarf weed', leaf: 'Dwarf weed', secondary: 'wine', level: 72, xp: 4062 },
];

/** The cleaned herbs it banks until they are brewed. */
export const LEAVES = [...new Set(POTIONS.map(p => p.leaf))];
export type Secondary = Potion['secondary'];

/** Other plans' leavings only: a leaf counts no further than the ones banked. */
const NOT_FETCHED: readonly Secondary[] = ['roots', 'ashes', 'horn'];
export const SECONDARY: Record<Secondary, string> = {
    snape: 'Snape grass',
    scale: 'Dragon scale dust',
    newt: 'Eye of newt',
    chocolate: 'Chocolate dust',
    berries: 'White berries',
    roots: 'Limpwurt root',
    ashes: 'Ashes',
    horn: 'Unicorn horn dust',
    wine: WINE,
};
const GROUPS: readonly Secondary[] = [
    'snape',
    'scale',
    'newt',
    'chocolate',
    'berries',
    'roots',
    'ashes',
    'horn',
    'wine',
];
export const RAW_SCALE = 'Blue dragon scale';
export const CHOCOLATE_BAR = exact('Chocolate bar', 'a secondary, ground to dust');

/** What a secondary is banked or held as before it is ground. */
const UNGROUND: Partial<Record<Secondary, string>> = { scale: RAW_SCALE, chocolate: CHOCOLATE_BAR };
export const UNF = 'Unfinished potion';
export const unfId = (p: Potion) => HERBS.find(h => h.key === p.herb)!.unf;

export const herbLevel = (v: PlanView) => v.level('Herblore');

/**
 * The game lets the bot make it: the level, and for a serum the diary. A serum cannot be poured out: with the shops bare
 * none is made of the last Vials.
 */
export const able = (v: PlanView, p: Potion) =>
    herbLevel(v) >= p.level && (p.secondary !== 'ashes' || (diaryRead(v) && !(vialsLast(v) && shopsBare(v))));
export const unlocked = (v: PlanView, s: Secondary) => POTIONS.filter(p => p.secondary === s && able(v, p));

/**
 * Banked Kwuarm left for the Super strength of a Slayer block to come (lib/slayer/potions.ts); near 99 every herb is brewed.
 * It still counts towards 99 (`xpInHand`): there or after the block it is brewed for about the same XP.
 */
const forSlayer = (v: PlanView, s: Secondary): number =>
    s === 'scale' && herbLevel(v) >= 60 && v.level('Slayer') < 99 && !finishing(v)
        ? Math.min(STRENGTH_KWUARM, banked(v, 'Kwuarm'))
        : 0;

/** Banked leaves of the group that the level makes a potion of. */
const leaves = (v: PlanView, s: Secondary) =>
    unlocked(v, s).reduce((n, p) => n + banked(v, p.leaf), 0) - forSlayer(v, s);

/** Banked unfinished potions, which only another run leaves: a batch takes its group's by obj id until one finds none. */
export const bankedUnf = (v: PlanView, s: Secondary) =>
    unlocked(v, s).length > 0 && v.count(`unf-none-${s}`) === 0 ? banked(v, UNF) : 0;

/** Potions a batch of the group can make, given Vials for the leaves. */
const mixable = (v: PlanView, s: Secondary) =>
    Math.min(leaves(v, s) + bankedUnf(v, s), Math.max(0, banked(v, SECONDARY[s]) - grassKept(v, s)));

/** Those it can make now: an unfinished potion has its Vial. */
export const potions = (v: PlanView, s: Secondary, noVial = dry(v)) =>
    noVial ? Math.min(bankedUnf(v, s), mixable(v, s)) : mixable(v, s);

/** The Snape grass Plague City's kit takes (plans/plague-kit.ts), kept while that costs no trip: once finishing, a grass trip picks it on top. */
const grassKept = (v: PlanView, s: Secondary) => (s === 'snape' && !v.questDone('elena') && !finishing(v) ? 1 : 0);

/** Leaves (banked and held) the group lacks a secondary for. */
export const deficit = (v: PlanView, s: Secondary) =>
    unlocked(v, s).reduce((n, p) => n + owned(v, p.leaf), 0) -
    forSlayer(v, s) -
    owned(v, SECONDARY[s]) -
    (UNGROUND[s] ? owned(v, UNGROUND[s]) : 0);

/** Blades of a trip that pay for its walks (238 ticks) and the wait it ends on: with fewer it was a poor one. */
export const POOR_BLADES = 5;

/** Poor trips after which the run does without grass; the leg after Slayer then looks once more. */
export const POOR_TRIPS = 2;

/** Poor trips are counted apart before and after the Slayer block, and kept over a restart (`keptCounts`). */
export const POOR = 'poor-grass';
export const POOR_LATE = 'poor-grass-late';
export const lateLeg = (v: PlanView) => v.level('Slayer') >= 2;
export const poorTrips = (v: PlanView) => v.count(lateLeg(v) ? POOR_LATE : POOR);

/** Others have the Snape grass: no more trips, and a leaf counts no further than the grass banked. */
export const noGrass = (v: PlanView) =>
    v.count(POOR) + v.count(POOR_LATE) > 0 &&
    poorTrips(v) >= (lateLeg(v) && v.count(POOR) >= POOR_TRIPS ? 1 : POOR_TRIPS);

/** Of the banked leaves, those the banked secondary finishes: the group's best potion first, as a batch takes them. */
const finishedLeaves = (v: PlanView, p: Potion): number => {
    const had = Math.max(
        0,
        banked(v, SECONDARY[p.secondary]) - (p.secondary === 'snape' && !v.questDone('elena') ? 1 : 0),
    );
    const before = POTIONS.slice(0, POTIONS.indexOf(p)).filter(q => q.secondary === p.secondary && able(v, q));
    const taken = before.reduce((n, q) => n + banked(v, q.leaf), 0);
    return Math.max(0, Math.min(banked(v, p.leaf), had - taken));
};

/** Cadantine lacking berries that pays for the trip before the end, and the fewer that do once finishing. */
export const BERRY_TRIP = 22;
export const BERRY_LAST = 6;

/** Berry trips that brought nothing (a player, no prayer points) after which the run does without. */
export const NO_BERRIES = 2;
export const noBerries = (v: PlanView) => v.count('no-berries') >= NO_BERRIES;

/**
 * The drops are never fetched, nor berries short of a trip's worth, nor Chocolate without Ardougne Teleport, nor newts
 * with both shops bare: no more
 * leaves than the banked secondary finishes.
 */
const brewableLeaves = (v: PlanView, p: Potion): number =>
    // The Tarromin the roots take is not there for the Ashes.
    p.secondary === 'ashes'
        ? Math.max(0, Math.min(banked(v, p.leaf) - banked(v, SECONDARY.roots), banked(v, SECONDARY.ashes)))
        : (p.secondary === 'snape' && noGrass(v)) || (p.secondary === 'newt' && noNewts(v))
          ? finishedLeaves(v, p)
          : NOT_FETCHED.includes(p.secondary) ||
              (p.secondary === 'berries' && (noBerries(v) || deficit(v, 'berries') < BERRY_LAST)) ||
              (p.secondary === 'chocolate' && !ardougne(v))
            ? Math.min(banked(v, p.leaf), banked(v, SECONDARY[p.secondary]))
            : banked(v, p.leaf);

/** The Apothecary takes the Diary once a serum is made (a banked one shows it), for two teleports. */
const SERUM = 'Serum 207 (3)';
const DIARY_XP = 8375;
export const NO_TRADE = 2;
const diaryWorth = (v: PlanView) =>
    banked(v, DIARY) > 0 && banked(v, SERUM) > 0 && v.count('no-trade') < NO_TRADE && herbLevel(v) < 99;
export const tradeDue = (v: PlanView) =>
    diaryWorth(v) && owned(v, 'Law rune') >= TRADE_LAW && owned(v, 'Fire rune') > 2 && owned(v, 'Water rune') > 1;

/** The Herblore XP held, with what the banked leaves' potions will pay. */
export const xpInHand = (v: PlanView) => {
    const potionXp = POTIONS.filter(p => able(v, p)).reduce((n, p) => n + brewableLeaves(v, p) * p.xp, 0);
    return xpOf(v, 'Herblore') + potionXp + (tradeDue(v) ? DIARY_XP : 0);
};

/** The banked leaves' potions reach level 99: from here every shortfall is worth a trip and any batch is brewed. */
export const finishing = (v: PlanView) => xpInHand(v) >= xpForLevel(99);
export const atLeast = (v: PlanView, n: number) => (finishing(v) ? 1 : n);

/**
 * The group a batch is withdrawn for: the first with a batch's worth (any, when finishing). Without a Vial the first with
 * an unfinished potion, and the last newts are brewed though they make no batch.
 */
export const batchGroup = (v: PlanView, noVial = dry(v)) => {
    const least = atLeast(v, BATCH);
    const first = (n: number) => GROUPS.find(s => potions(v, s, noVial) >= n);
    return first(least) ?? (noVial ? first(1) : newtsGone(v) && potions(v, 'newt') > 0 ? 'newt' : undefined);
};

/** The next batch's group and its size, for what it lacks of vials and newts: every leaf of one is worth newts to buy. */
export const nextBatch = (v: PlanView) => {
    const noVial = dry(v);
    const least = atLeast(v, BATCH);
    const now = batchGroup(v, noVial);
    const s = now ?? GROUPS.find(g => mixable(v, g) >= least) ?? (newtLeaves(v) && !noNewts(v) ? 'newt' : undefined);
    if (!s) return undefined;
    const most = now && (noVial || newtsGone(v)) ? potions(v, s, noVial) : s === 'newt' ? leaves(v, s) : mixable(v, s);
    return { s, n: Math.min(BATCH, most) };
};

/** Vials the next batch takes: the unfinished potions go first and have theirs. */
export const vialsNeeded = (v: PlanView) => {
    const b = nextBatch(v);
    return b ? Math.max(0, b.n - bankedUnf(v, b.s)) : 0;
};

/**
 * Where the next batch's Vials come from, by ticks a Vial banked: Aemad 2; the bot's own empty ones and potions, poured out
 * and filled at the Falador fountain, 2.8 at 28 a load and some 4 at a batch; Jatix's empties about 6; Razmire in Mort'ton 16 (390 for
 * 24, measured 2026-12-24), once, as those Vials are then poured out in their turn. The few potions that make no batch
 * come last. Undefined: every one is bare.
 */
export const vialsFrom = (v: PlanView): 'aemad' | 'pour' | 'jatix' | 'razmire' | undefined => {
    const own = ownVials(v);
    const pours = own > 0 && own >= vialsNeeded(v) - vialsHad(v);
    if (pours && poolGoesRound(v)) return 'pour';
    if (canBuyVials(v)) return 'aemad';
    if (pours) return 'pour';
    if (jatixVials(v)) return 'jatix';
    if (razmireOpen(v)) return 'razmire';
    return own > 0 ? 'pour' : undefined;
};

/** Vials the next batch lacks and the way to 99 still takes. */
export const vialsShort = (v: PlanView) => vialsHad(v) < vialsNeeded(v) && vialsWanted(v) > 0;

/** They are fetched first. With every source bare it brews with those there are, then pours those potions out. */
export const vialsLack = (v: PlanView) => vialsShort(v) && (vialsFrom(v) !== undefined || vialsHad(v) === 0);

/** Leaves for a batch wait for newts. */
const newtLeaves = (v: PlanView) => leaves(v, 'newt') >= atLeast(v, BATCH);
const newtsGone = (v: PlanView): boolean => newtLeaves(v) && noNewts(v);
export const newtsLack = (v: PlanView) => {
    const b = nextBatch(v);
    return b?.s === 'newt' && owned(v, 'Eye of newt') < b.n;
};

/** Vials (or newts) the next batch lacks. */
export const vialsDue = (v: PlanView) => vialsLack(v) || newtsLack(v);

/**
 * Coins a route asks before the leg, for the Vials and newts it buys next: what the nearest Man gives (plans/leg-coins.ts).
 * Newts count though there are no coins for them, which the plan then does without.
 */
export const shoppingCoins = (v: PlanView) =>
    vialsDue(v) || (newtLeaves(v) && owned(v, 'Eye of newt') < Math.min(BATCH, leaves(v, 'newt'))) ? 100 : 0;
export const chocolateDue = (v: PlanView) =>
    ardougne(v) &&
    !noPestle(v) &&
    herbLevel(v) >= 26 &&
    deficit(v, 'chocolate') >= (finishing(v) ? CHOCOLATE_LAST : CHOCOLATE_TRIP);

/** Harralander lacking chocolate that pays for the gnome walk, and the fewer that do once finishing. */
const CHOCOLATE_TRIP = 20;
const CHOCOLATE_LAST = 4;
export const cleanableIds = (v: PlanView) => HERBS.filter(h => herbLevel(v) >= h.cleanLevel).map(h => h.grimy);

/** The pack holds a potion's herb or unfinished potion with what finishes it. */
export const brewable = (v: PlanView) =>
    POTIONS.some(
        p =>
            able(v, p) &&
            v.inv(SECONDARY[p.secondary]) > 0 &&
            ((v.inv(p.leaf) > 0 && vials(v) > 0) || v.state.inventory.some(i => i.id === unfId(p))),
    );
