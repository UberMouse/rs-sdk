// What the plans of the way from Magic 66 to 99 ask of the account and the Guild's shelf (plans/lib/magic-mix.ts reckons it):
// plans/rune-coins.ts, plans/guild-mix.ts and plans/runes-to-99.ts.
import type { PlanView } from '@conductor/lib/plan';
import { MAX_XP } from '@conductor/lib/xp';
import { GUILD_STORE, owned, xpOf } from '@conductor/plans/lib/ironman';
import {
    COINS_A_TICK,
    type Counts,
    GUILD_RUNES,
    type GuildRune,
    heldCasts,
    magicMix,
    type Mix,
    RUNES,
    STAFFS,
} from '@conductor/plans/lib/magic-mix';
import { GUILD_TITLE } from '@conductor/plans/lib/nature-shelf';
import { inEast, inYanilleLand } from '@conductor/plans/lib/sail';

/** Until somebody has looked: what the public shelf held on 24 December. The rest was full. */
const TYPICAL: Counts = { 'Nature rune': 120, 'Law rune': 280, 'Blood rune': 300 };
/** Kept back from the counter: both ships, should no Law rune be had for the way to the jail. */
export const PURSE = 150;
/** From the store to the Knights and back up to it. */
const BACK_FOR_COINS = 280;

export const magicDone = (v: PlanView) => v.level('Magic') >= 99;
const missing = (v: PlanView) => Math.max(0, MAX_XP - xpOf(v, 'Magic'));
const counts = (of: (r: GuildRune) => number): Counts => Object.fromEntries(RUNES.map(r => [r, of(r)]));

const shelfNow = (v: PlanView): Counts => {
    const seen = RUNES.some(r => v.shelf(GUILD_TITLE, r) !== undefined);
    return counts(r => v.shelf(GUILD_TITLE, r)?.count ?? (seen ? 0 : (TYPICAL[r] ?? GUILD_RUNES[r][0])));
};
const ownedStaffs = (v: PlanView) => STAFFS.filter(s => v.held(s) + (v.bank(s) ?? 0) > 0);
export const heldStaffs = (v: PlanView) => STAFFS.filter(s => v.held(s) > 0);

/**
 * What a coin is worth in ticks while a mix is put together: from nearly nothing to a lot. The mixes are put together one rune
 * after another (plans/lib/magic-mix.ts), so the one made for another price is often the better at the real one.
 */
const WORTH = [200, 30, COINS_A_TICK, 10, 5, 3];
/** The mixes for what is still to do, with everything owned counted. */
const mixes = (v: PlanView, paladins = false): Mix[] =>
    WORTH.map(coinsATick =>
        magicMix({
            xp: xpOf(v, 'Magic'),
            held: counts(r => owned(v, r)),
            shelf: shelfNow(v),
            owned: ownedStaffs(v),
            sold: STAFFS.filter(s => (v.shelf(GUILD_TITLE, s)?.count ?? 1) > 0),
            paladins,
            coinsATick,
        }),
    );
const least = (of: Mix[], cost: (m: Mix) => number) =>
    of.reduce((a, m) => ((a.enough === m.enough ? cost(m) < cost(a) : m.enough) ? m : a));
/** The one that is through first, its coins earned at the Knights (`play` has the Paladins). */
const quickest = (of: Mix[]) => least(of, m => m.play + m.coins / COINS_A_TICK);

/** What the pack's runes come to. */
export const packCasts = (v: PlanView) =>
    heldCasts(
        counts(r => v.inv(r)),
        heldStaffs(v),
    );
/** In the Guild's store. */
export const inStore = (v: PlanView) => v.within({ ...GUILD_STORE, radius: 6 });
/** East of the ships' water; Falador Teleport lands west of sail.ts's line. */
export const jailSide = (v: PlanView) => inEast(v) || (v.x > 2880 && v.z > 3250);
/**
 * What the damage rolls may keep back, more than twice their spread (450 XP a cast): 359 casts bought to the last XP ended
 * 1,671 short of 99, and the way back for them is 1,000 ticks.
 */
const luck = (casts: number) => 1_000 * Math.sqrt(casts);
/** The pack takes it to 99: at the counter with the luck reckoned in, on the way as it is. */
export const stocked = (v: PlanView) => {
    if (magicDone(v)) return true;
    const { xp, casts } = packCasts(v);
    return xp >= missing(v) + (inStore(v) ? luck(casts) : 0);
};
/** The casts have begun and are not through: nobody leaves for a few runes more before that. Not by the Guild, where a pack half
 * bought after a death is no reason to leave the counter. */
const BEGUN = 68;
const WORTH_CASTING = 15_000;
/** At the jail with nearly all of it, bad luck of the first casts included. */
const NEARLY = 0.9;
export const loaded = (v: PlanView) =>
    stocked(v) ||
    (jailSide(v) && packCasts(v).xp >= NEARLY * missing(v)) ||
    (v.level('Magic') >= BEGUN && !inYanilleLand(v) && packCasts(v).xp >= Math.min(WORTH_CASTING, missing(v)));

/**
 * Coins to hold at the Knights, those in the bank aside: no more for a shelf others buy from meanwhile, as a thriftier mix
 * makes up a few thousand (`purchase`), and 1,000 coins are 65 ticks.
 */
export const coinsWanted = (v: PlanView) =>
    Math.max(0, quickest(mixes(v, true)).coins + PURSE - (v.bank('Coins') ?? 0));
export const chaosWanted = (v: PlanView) => quickest(mixes(v, true)).steal;

/**
 * What to buy with the coins held: the least casting they pay for. `short` when they do not reach 99, or only by casts that take
 * longer than the way back to the Knights for the quickest mix: then it is as much of that as they pay for, before others take it.
 */
export function purchase(v: PlanView): { mix: Mix; short: boolean } {
    const coins = v.coins - PURSE;
    const all = mixes(v);
    const usual = quickest(all);
    const paid = all.filter(m => m.enough && m.coins <= coins);
    if (paid.length === 0) return { mix: usual, short: true };
    const mix = least(paid, m => m.play);
    const back = BACK_FOR_COINS + Math.max(0, usual.coins - coins) / COINS_A_TICK;
    return mix.play - usual.play <= back ? { mix, short: false } : { mix: usual, short: true };
}
