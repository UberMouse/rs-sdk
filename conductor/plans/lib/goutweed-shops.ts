// Where the goutweed herb loop gets its Vials, Eyes of newt and Water runes: which shelf still has them and what the way
// there takes. With every shelf bare its own brewed potions are poured out, and their Vials go round again.
import { TELEPORTS } from '@conductor/actions/teleport';
import type { PlanView } from '@conductor/lib/plan';
import { lacksIn } from '@conductor/lib/restock';
import { POTIONS_PER_BLOCK } from '@conductor/lib/slayer/potions';
import type { EndedRun } from '@conductor/lib/task';
import { xpForLevel } from '@conductor/lib/xp';
import { banked, owned, xpOf } from '@conductor/plans/lib/ironman';
import * as shelves from '@conductor/plans/lib/shelves';
import { bareLines, filledUp, isBare, leftBare, nextShelf } from '@conductor/plans/lib/shelves';
import { nearNpc } from '@conductor/plans/lib/view';
import { potionName } from '@conductor/tasks/herblore';
import { inMorytania, west } from '@conductor/plans/lib/goutweed-places';

/** Potions a bank trip brews, one slot each for the herb, the Vial of water and the secondary. */
export const BATCH = 9;

/** Banked Vials of water from which a visit is for Eyes of newt alone, which needs no fountain. */
const VIALS_ENOUGH = 2 * BATCH;

/** Coins under which no Vials are bought (Aemad's price stops at 15, a Jatix visit costs more). */
export const MIN_COINS = 15;
export const WATER_PRICE = shelves.BETTY.sells['Water rune']!;
export const NEWT_PRICE = shelves.JATIX.sells['Eye of newt']!;

/** Law runes owned that the two casts of the trade, or of Razmire's trip, are spent from: the rest cover a storeroom trip and the way home. */
export const TRADE_LAW = 8;
export const vials = (v: PlanView) => v.inv('Vial of water');

/** Vials the next batch has: the pack's empty ones are filled on the way to the bank. */
export const vialsHad = (v: PlanView) => owned(v, 'Vial of water') + v.inv('Vial');

/**
 * Ardougne Teleport, the way to Aemad and the gnome grocers. It also needs the Plague City scroll read, which nothing
 * here can see: after NO_ARDOUGNE casts with none that worked, or visits to Aemad that bought nothing, the run does
 * without (Jatix's empty Vials).
 */
export const NO_ARDOUGNE = 3;
export const ardougne = (v: PlanView) =>
    v.questDone('elena') &&
    v.level('Magic') >= TELEPORTS.ardougne.level &&
    (v.count('ardougne-cast') > 0 || v.count('no-ardougne') < NO_ARDOUGNE) &&
    v.count('no-aemad') < NO_ARDOUGNE;

/** Runes for the cast out (2 Law, 2 Water) and the one home (1 of each), and Coins to spend there. */
export const canGoWest = (v: PlanView) =>
    ardougne(v) && owned(v, 'Law rune') >= 3 && owned(v, 'Water rune') >= 3 && owned(v, 'Coins') >= MIN_COINS;

/** Vials the account has, those of the potions that can be poured out included: they go round. */
const vialPool = (v: PlanView) => vialsHad(v) + banked(v, 'Vial') + brewedPotions(v);
/** The Vials the account has go round by themselves: no trip is made for more, though a bot that stands beside Aemad buys. */
export const poolGoesRound = (v: PlanView) => vialPool(v) >= VIALS_ENOUGH;
const brewedPotions = (v: PlanView) => BREWED.reduce((n, potion) => n + banked(v, potion), 0);

/**
 * His Vials gone or too dear: the run buys no more there (his casts and the grocers still count). With under two batches of
 * its own it asks again once the shelf may have filled up, for three Law runes: a round of two Vials takes some 200 ticks.
 */
export const aemadBare = (v: PlanView) =>
    isBare(v, shelves.AEMAD, 'Vial of water') &&
    !(
        vialPool(v) < VIALS_ENOUGH &&
        owned(v, 'Law rune') >= (west(v) ? 1 : TRADE_LAW) &&
        filledUp(v, shelves.AEMAD, 'Vial of water')
    );
export const canBuyVials = (v: PlanView) => canGoWest(v) && !aemadBare(v);

/** A visit that bought nothing for another reason than a bare shelf gets NO_ARDOUGNE tries. */
export const aemadMiss = (r: EndedRun): string[] => {
    if (r.status === 'done' || (r.inventoryDelta['Vial of water'] ?? 0) > 0) return bareLines(r);
    return lacksIn(r.diagnostics).length > 0 ? bareLines(r) : ['no-aemad'];
};

/**
 * The brewed potions whose Vials are used again: nobody drinks or trades them later in the route. A Serum 207 (the diary's
 * trade, Mort'ton) and the antipoisons are never poured out.
 */
export const POURED = [
    'Prayer potion',
    'Fishing potion',
    'Energy potion',
    'Antifire potion',
    'Ranging potion',
    'Super defence',
    'Weapon poison',
    'Attack potion',
    'Super attack',
    'Strength potion',
    'Super strength',
];

/** As the bank and the pack name them. */
export const BREWED = POURED.map(potionName);

/** The Slayer block's boosts, with the better potion that takes the place of one. */
const SLAYER_BOOSTS: Record<string, string | undefined> = {
    'Super attack': undefined,
    'Attack potion': 'Super attack',
    'Super strength': undefined,
    'Strength potion': 'Super strength',
};

/** Of a brewed potion, those a later leg wants: a block's worth of each boost until Slayer is 99, a poison for the dagger. */
const potionsWanted = (v: PlanView, potion: string): number => {
    if (v.level('Slayer') >= 99) return 0;
    if (potion === 'Weapon poison') return 1;
    if (!(potion in SLAYER_BOOSTS)) return 0;
    const better = SLAYER_BOOSTS[potion];
    return Math.max(0, POTIONS_PER_BLOCK - (better ? banked(v, potionName(better)) : 0));
};

/** What there is to pour, by potion. The rest stays banked: with every shop bare a batch of Vials goes round first. */
export const pourable = (v: PlanView): { potion: string; n: number }[] => {
    let spare = shopsBare(v) ? Math.max(0, vialPool(v) - BATCH) : Infinity;
    const kept = new Map<string, number>();
    for (const potion of ['Weapon poison', ...Object.keys(SLAYER_BOOSTS)]) {
        const n = Math.min(spare, potionsWanted(v, potion), banked(v, potionName(potion)));
        kept.set(potion, n);
        spare -= n;
    }
    return POURED.map(potion => ({ potion, n: banked(v, potionName(potion)) - (kept.get(potion) ?? 0) })).filter(
        p => p.n > 0,
    );
};

/** Pouring that failed this often is left for the shelves. */
export const NO_POUR = 'no-pour';
export const NO_POURS = 2;
const potionsToPour = (v: PlanView) => (v.count(NO_POUR) < NO_POURS ? pourable(v).reduce((sum, p) => sum + p.n, 0) : 0);

/** Vials the bank gives for a walk to the fountain: empty ones, and those of its potions. */
export const ownVials = (v: PlanView) => banked(v, 'Vial') + potionsToPour(v);

/** Trips to Razmire that brought no Vials, for whatever reason: one is enough. */
export const NO_RAZMIRE = 'no-razmire';

/** A count of this trip alone, by its number: no trip is charged with, or served by, what another left. */
export const ofTrip = (v: PlanView, name: string) => `${name}-${v.timesDone('to-razmire')}`;

/** This trip's dose given him; and what went wrong beside him (a talk cut off, another player's click that turned him). */
export const DOSED = 'razmire-dosed';
export const RAZMIRE_MISS = 'razmire-miss';
export const RAZMIRE_TRIES = 3;
export const razmireMisses = (v: PlanView) => v.count(ofTrip(v, RAZMIRE_MISS));

/** Ticks for the serum, the way there and back to the bank (played 2026-12-24), and the Vials that fit beside runes, Coins and the serum. */
const RAZMIRE_TICKS = 414;
const RAZMIRE_LOAD = 24;

/** Coins the trip takes, and a Vial's price over a load at the dearer of the two played (95 for 24). */
export const RAZMIRE_COINS = 500;
const RAZMIRE_PRICE = 4;

/**
 * Ticks a potion takes at the bank and the fountain while `pool` Vials go round: 38 for 5 (public run 2026-12-24), 2.8 a Vial
 * for a full load. The part that no pool changes is left out.
 */
const roundTicks = (pool: number) => 18 / pool + 9 / Math.min(pool, BATCH);

/** The potions 99 still takes save more ticks with his Vials going round than the trip costs: over some 110 with 5 Vials. */
const razmirePays = (v: PlanView) => {
    const left = potionsLeft(v);
    const pool = vialPool(v);
    if (pool === 0) return left > 0;
    const load = Math.min(RAZMIRE_LOAD, Math.floor(Math.min(RAZMIRE_COINS, owned(v, 'Coins')) / RAZMIRE_PRICE));
    // the serum still to make takes a Vial out of the pool
    const after = pool + load - (shelves.RAZMIRE.serves!(v) ? 0 : 1);
    return left * (roundTicks(pool) - roundTicks(Math.min(28, after))) > RAZMIRE_TICKS;
};
export const razmireCured = (v: PlanView) => v.count(shelves.RAZMIRE_CURED) > 0;

/** Vials that can go into a batch: not those of potions that would not pour. */
const vialsUsable = (v: PlanView) =>
    owned(v, 'Vial of water') + owned(v, 'Vial') + (v.count(NO_POUR) < NO_POURS ? brewedPotions(v) : 0);

/** For the one serum, whose doses are for as many trips. Never of the last Vial: he may have none, and nothing is left to brew in. */
const canMakeSerum = (v: PlanView) =>
    vialsUsable(v) >= 2 &&
    v.questDone('mortton') &&
    v.level('Herblore') >= 15 &&
    ['Tarromin', 'Ashes', 'Vial of water'].every(item => owned(v, item) > 0);

/** Beside Razmire with nothing bought yet and tries left. Any other end goes home. */
export const atRazmire = (v: PlanView, tries = RAZMIRE_TRIES) =>
    inMorytania(v) &&
    (v.lastDone('to-razmire', 'razmire-dose', 'razmire-wake') ||
        v.lastFailed('razmire-dose', 'razmire-wake', 'razmire')) &&
    razmireMisses(v) < tries &&
    !isBare(v, shelves.RAZMIRE, 'Vial of water') &&
    vials(v) === 0 &&
    !v.full;

/** He answers this account, on this trip: whoever turned him Afflicted since, a talk makes him well. */
export const razmireServes = (v: PlanView) => razmireCured(v) || v.count(ofTrip(v, DOSED)) > 0;
export const razmireUp = (v: PlanView) => nearNpc(v, /^Razmire Keelgan$/);
export const EITHER_RAZMIRE = '^(Afflicted\\(Razmire\\)|Razmire Keelgan)$';
export const razmireOpen = (v: PlanView) =>
    (nextShelf(v, 'Vial of water', [shelves.RAZMIRE]) !== undefined ||
        (canMakeSerum(v) && !isBare(v, shelves.RAZMIRE, 'Vial of water'))) &&
    v.count(NO_RAZMIRE) === 0 &&
    v.level('Magic') >= TELEPORTS.falador.level &&
    owned(v, 'Law rune') >= TRADE_LAW &&
    owned(v, 'Water rune') >= 1 &&
    owned(v, 'Fire rune') > 2 &&
    owned(v, 'Coins') >= MIN_COINS &&
    razmirePays(v);
export const jatixVials = (v: PlanView) =>
    nextShelf(v, 'Vial', [shelves.JATIX]) !== undefined && owned(v, 'Coins') >= MIN_COINS;

/** So few that a batch lost for good is felt. */
export const vialsLast = (v: PlanView) => vialPool(v) < VIALS_ENOUGH + BATCH;

/** No shop sells a Vial: those the account has go round. */
export const shopsBare = (v: PlanView): boolean => !canBuyVials(v) && !jatixVials(v) && !razmireOpen(v);

/** No Vial left either: only an unfinished potion can still be brewed. */
export const dry = (v: PlanView): boolean => vialsHad(v) === 0 && ownVials(v) === 0 && shopsBare(v);

/** Jatix's Eyes of newt (about 108 ticks a visit), else Betty's in Port Sarim (some 200): hers first while his are known to be gone. */
export const newtsFrom = (v: PlanView) => {
    const [near, far] = [shelves.JATIX, shelves.BETTY];
    return nextShelf(v, 'Eye of newt', leftBare(v, near, 'Eye of newt') ? [far, near] : [near, far]);
};

/** None to be had, at the shops or for want of coins: a leaf counts no further than those banked, and goutweed goes on. */
export const noNewts = (v: PlanView): boolean => newtsFrom(v) === undefined || owned(v, 'Coins') < MIN_COINS;

/** Eyes of newt kept banked: a visit tops up to this beside its Vials. */
const NEWT_STOCK = 13;

/** Eyes of newt to buy at Jatix; empty Vials take the other slots where no nearer source has them. */
export const newtsToBuy = (v: PlanView, slots: number) => {
    if (isBare(v, shelves.JATIX, 'Eye of newt')) return 0;
    const vialsNearer = canBuyVials(v) || banked(v, 'Vial of water') >= VIALS_ENOUGH || ownVials(v) >= VIALS_ENOUGH;
    return vialsNearer || isBare(v, shelves.JATIX, 'Vial') ? slots : Math.max(0, NEWT_STOCK - owned(v, 'Eye of newt'));
};

/**
 * Herblore XP a Vial of water is brewed into, on average over the herb table: how many the rest of the way takes. c6fresh1
 * took 337 for 642,646 XP. A visit for chocolate buys what is short.
 */
const XP_PER_VIAL = 1900;
const VIAL_STOCK = 500;

/** Potions 99 still takes, at most VIAL_STOCK. */
const potionsLeft = (v: PlanView) =>
    Math.min(VIAL_STOCK, Math.ceil(Math.max(0, xpForLevel(99) - xpOf(v, 'Herblore')) / XP_PER_VIAL));

/** Vials still to buy at Aemad's for the rest of the way to 99, the pack's counted. */
export const vialsWanted = (v: PlanView) => potionsLeft(v) - banked(v, 'Vial of water') - vials(v);

/** Water runes owned under which Betty (Port Sarim, stock 1,000) is visited, and how many a visit buys (4-6 coins each). */
export const WATER_LOW = 10;
export const waterLow = (v: PlanView) => owned(v, 'Water rune') < WATER_LOW;
export const noPestle = (v: PlanView) => owned(v, 'Pestle and mortar') === 0;
