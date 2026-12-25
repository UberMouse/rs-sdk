// What to buy at the Magic Guild for the way from Magic 66 to 99, whatever its shelf holds: the cheapest XP first, in ticks. A
// rune costs the ticks its coins take at the Knights and the ticks of its cast, and its price rises 1% with each one bought, so a mix
// of all kinds beats any one of them:
//   High Alchemy on Mind and Body runes  1,625 XP, 1 tick in the delay after a spell (tasks/cast-pen.ts), 5 alone
//   Camelot Teleport                     1,388 XP, 4 ticks (tasks/teleport-xp.ts)
//   Bolts, Blasts and Waves              at the prisoners of Port Sarim jail
// With many Nature runes nothing else is needed; with none the Chaos and Death runes do it; short of those too, the Paladins'
// pockets give Chaos runes for fewer ticks than an emptied shelf asks.
import { COMBAT_SPELLS } from '@conductor/lib/spells';
import { MAX_XP } from '@conductor/lib/xp';
import { runePrice } from '@conductor/plans/lib/ironman';

/** What the shelf holds when full, and base costs (server/content area_yanille/configs/magic_guild, skill_magic/configs/runes.obj). */
export const GUILD_RUNES = {
    'Nature rune': [1000, 20],
    'Law rune': [1000, 40],
    'Blood rune': [1000, 50],
    'Death rune': [1000, 30],
    'Chaos rune': [1000, 15],
    'Air rune': [3000, 4],
    'Fire rune': [3000, 4],
    'Water rune': [3000, 4],
    'Earth rune': [3000, 4],
    'Mind rune': [3000, 3],
    'Body rune': [3000, 3],
} as const;
export type GuildRune = keyof typeof GUILD_RUNES;
export const RUNES = Object.keys(GUILD_RUNES) as GuildRune[];
export type Counts = Partial<Record<GuildRune, number>>;
export type Staff = 'Staff of air' | 'Staff of fire';
export const STAFFS: readonly Staff[] = ['Staff of fire', 'Staff of air'];
const STAFF_COINS = 1_520;
/** What an alch is cast on: stacked, cheap, and never short on the public shelf. */
export const JUNK = ['Mind rune', 'Body rune'] as const;

/** Coins a tick at the Knights of Ardougne from Thieving 90. */
export const COINS_A_TICK = 15;
/** Ticks a Chaos rune takes from the Paladins, their coins counted as the Knights'. */
export const PALADIN_CHAOS_TICKS = 5;
const ALCH_XP = 1_625;
export const TELE_XP = 1_387;
const TELE_TICKS = 4;
const ALCH_ALONE = 5;
const ALCH_WOVEN = 1;
/** The five of the spell's delay, and a share of the waits for a prisoner. */
const CAST_TICKS = 6;
/** From the Guild to the jail (Falador Teleport), and to walk up to the bars. */
const JAIL_TRIP = 220;
/** Bought over what the averages say. */
const SPARE = 1.03;
/**
 * What the damage rolls may keep back, more than twice their spread (450 XP a cast): 359 casts bought to the last XP ended
 * 1,671 short of 99, and the way back for them is 1,000 ticks.
 */
export const luck = (casts: number) => 1_000 * Math.sqrt(casts);

/** The spells' own XP in tenths and most damage (magic_combat_spells.dbrow). */
const DAMAGE = {
    'Wind Bolt': [135, 9],
    'Fire Bolt': [225, 12],
    'Wind Blast': [255, 13],
    'Water Blast': [285, 14],
    'Earth Blast': [315, 15],
    'Fire Blast': [345, 16],
    'Wind Wave': [360, 17],
    'Water Wave': [375, 18],
    'Earth Wave': [400, 19],
    'Fire Wave': [425, 20],
} as const;
type Spell = keyof typeof DAMAGE;
/** At the jail's prisoners: Fire Blast made 1,190 and Fire Bolt 805 (240 casts of each, played). */
const castXp = (s: Spell) => DAMAGE[s][0] * 2.5 + DAMAGE[s][1] * 20.5;
/**
 * The spells in the order the elements are worth most on them, by the staff worn: an element lifts a Bolt by more XP than a
 * Blast, and that by more than a Wave. The Staff of fire is worn first, as the alchs in between need it.
 */
export const CAST_ORDER: Record<Staff, readonly Spell[]> = {
    'Staff of fire': ['Fire Bolt', 'Fire Blast', 'Fire Wave'],
    'Staff of air': [
        'Fire Bolt',
        'Fire Blast',
        'Earth Blast',
        'Water Blast',
        'Fire Wave',
        'Earth Wave',
        'Water Wave',
        'Wind Wave',
        'Wind Blast',
        'Wind Bolt',
    ],
};
const STAFF_RUNE: Record<Staff, GuildRune> = { 'Staff of fire': 'Fire rune', 'Staff of air': 'Air rune' };
const RARE = ['Chaos rune', 'Death rune', 'Blood rune'] as const;
const SPELLS = (Object.keys(DAMAGE) as Spell[]).map(name => {
    const runes = Object.entries(COMBAT_SPELLS[name].runes) as [GuildRune, number][];
    const rare = runes.find(([r]) => (RARE as readonly string[]).includes(r))![0];
    return { name, xp: castXp(name), rare, elements: runes.filter(([r]) => r !== rare) };
});

export interface MixInput {
    /** Magic XP now. */
    xp: number;
    /** What is owned already, which costs nothing. */
    held?: Counts;
    /** What the shelf holds; a rune left out is on it in full. */
    shelf?: Counts;
    /** The staffs owned, and the ones on the shelf. */
    owned?: readonly Staff[];
    sold?: readonly Staff[];
    /** Chaos runes may come from the Paladins too. */
    paladins?: boolean;
    /** Fewer: a purse that is short makes coins dearer than the Knights' ticks. */
    coinsATick?: number;
}
export interface Mix {
    /** Runes still to buy, and staffs. */
    buy: Counts;
    staffs: Staff[];
    /** What those cost. */
    coins: number;
    /** Chaos runes to steal. */
    steal: number;
    /** Ticks of the casts and of the coins still to earn. */
    ticks: number;
    /** Of those, the casts and the way to the jail. */
    play: number;
    /** Magic XP it makes, and whether that is enough. */
    xp: number;
    enough: boolean;
    casts: number;
    alchs: number;
    teleports: number;
}

/** The runes of one shelf as they are taken: held ones first, for nothing. */
class Shelf {
    readonly buy: Counts = {};
    private readonly used: Counts = {};
    constructor(
        private readonly held: Counts,
        private readonly stock: Counts,
    ) {}
    private onShelf = (r: GuildRune) => Math.max(0, this.stock[r] ?? GUILD_RUNES[r][0]);
    /** Coins for `n` more, or undefined when the shelf has too few. */
    price(r: GuildRune, n: number, from = this.used[r] ?? 0): number | undefined {
        const [full, base] = GUILD_RUNES[r];
        const held = this.held[r] ?? 0;
        const stock = this.onShelf(r);
        if (from + n > held + stock) return undefined;
        const gone = Math.max(0, full - stock);
        let coins = 0;
        for (let i = Math.max(from, held); i < from + n; i++) coins += runePrice(base, gone + i - held);
        return coins;
    }
    take(r: GuildRune, n: number) {
        const used = (this.used[r] ?? 0) + n;
        this.used[r] = used;
        const bought = used - (this.held[r] ?? 0);
        if (bought > 0) this.buy[r] = bought;
    }
}

interface Option {
    /** Ticks for each XP. */
    rate: number;
    xp: number;
    coins: number;
    ticks: number;
    runes: [GuildRune, number][];
    kind: 'cast' | 'stolen' | 'alch' | 'tele';
}

/** The cheapest way with these staffs: `spells` false stays out of the jail. */
function withStaffs(input: MixInput, staffs: Staff[], spells: boolean): Mix {
    const { xp, held = {}, shelf = {}, owned = [], paladins = false, coinsATick = COINS_A_TICK } = input;
    const store = new Shelf(held, shelf);
    const free = (r: GuildRune, staff?: Staff) =>
        (r === 'Air rune' && staff === 'Staff of air') || (r === 'Fire rune' && staff === 'Staff of fire');
    const rest = Math.max(0, MAX_XP - xp);
    const mix = { made: 0, casts: 0, alchs: 0, teleports: 0, steal: 0, ticks: 0, coins: 0 };
    /** What the counter is left with (magic-way.ts `stocked`), or the mix is enough where the pack is not. */
    const need = () => Math.max(rest * SPARE, rest + luck(mix.casts));
    const priced = (runes: [GuildRune, number][]) => {
        let coins = 0;
        for (const [r, n] of runes) {
            const c = store.price(r, n);
            if (c === undefined) return undefined;
            coins += c;
        }
        return coins;
    };
    /** The elements not given by the better of the staffs. */
    const elements = (runes: [GuildRune, number][]) => {
        let best: { runes: [GuildRune, number][]; coins: number } | undefined;
        for (const staff of staffs.length ? staffs : [undefined]) {
            const left = runes.filter(([r]) => !free(r, staff));
            const coins = priced(left);
            if (coins !== undefined && (!best || coins < best.coins)) best = { runes: left, coins };
        }
        return best;
    };
    const next = (): Option | undefined => {
        let best: Option | undefined;
        const offer = (o: Omit<Option, 'rate'>) => {
            const rate = (o.ticks + o.coins / coinsATick) / o.xp;
            if (!best || rate < best.rate) best = { ...o, rate };
        };
        if (spells)
            for (const s of SPELLS) {
                const e = elements(s.elements);
                if (!e) continue;
                const rare = store.price(s.rare, 1);
                if (rare !== undefined)
                    offer({
                        xp: s.xp,
                        coins: rare + e.coins,
                        ticks: CAST_TICKS,
                        runes: [[s.rare, 1], ...e.runes],
                        kind: 'cast',
                    });
                if (paladins && s.rare === 'Chaos rune')
                    offer({
                        xp: s.xp,
                        coins: e.coins,
                        ticks: CAST_TICKS + PALADIN_CHAOS_TICKS,
                        runes: e.runes,
                        kind: 'stolen',
                    });
            }
        const junk = JUNK.map(r => ({ r, coins: store.price(r, 1) }))
            .filter(j => j.coins !== undefined)
            .sort((a, b) => a.coins! - b.coins!)[0];
        const alch = elements([['Fire rune', 5]]);
        const nature = store.price('Nature rune', 1);
        if (junk && alch && nature !== undefined)
            offer({
                xp: ALCH_XP,
                coins: nature + junk.coins! + alch.coins,
                ticks: mix.alchs < mix.casts ? ALCH_WOVEN : ALCH_ALONE,
                runes: [['Nature rune', 1], [junk.r, 1], ...alch.runes],
                kind: 'alch',
            });
        const air = elements([['Air rune', 5]]);
        const law = store.price('Law rune', 1);
        if (air && law !== undefined)
            offer({
                xp: TELE_XP,
                coins: law + air.coins,
                ticks: TELE_TICKS,
                runes: [['Law rune', 1], ...air.runes],
                kind: 'tele',
            });
        return best;
    };
    while (mix.made < need()) {
        const o = next();
        if (!o) break;
        for (const [r, n] of o.runes) store.take(r, n);
        mix.made += o.xp;
        mix.coins += o.coins;
        mix.ticks += o.ticks;
        if (o.kind === 'alch') mix.alchs++;
        else if (o.kind === 'tele') mix.teleports++;
        else mix.casts++;
        if (o.kind === 'stolen') mix.steal++;
    }
    const toBuy = staffs.filter(s => !owned.includes(s));
    const coins = mix.coins + toBuy.length * STAFF_COINS;
    const play = Math.round(mix.ticks + (mix.casts > 0 ? JAIL_TRIP : 0));
    return {
        buy: store.buy,
        staffs: toBuy,
        coins,
        steal: mix.steal,
        ticks: Math.round(play + coins / coinsATick),
        play,
        xp: Math.round(mix.made),
        enough: mix.made >= need(),
        casts: mix.casts,
        alchs: mix.alchs,
        teleports: mix.teleports,
    };
}

/** What the runes held come to with those staffs, cast in CAST_ORDER, with a Law rune kept for the way to the jail; without a staff all
 * their runes are paid. */
export function heldCasts(
    held: Counts,
    staffs: readonly Staff[],
): { xp: number; casts: number; alchs: number; teleports: number } {
    const left = { ...held };
    const have = (r: GuildRune) => left[r] ?? 0;
    const pay = (runes: [string, number][], most: number) => {
        const n = Math.min(most, ...runes.map(([r, each]) => Math.floor(have(r as GuildRune) / each)));
        for (const [r, each] of runes) left[r as GuildRune] = have(r as GuildRune) - n * each;
        return n;
    };
    const without = (runes: [string, number][], staff?: Staff) =>
        runes.filter(([r]) => !staff || r !== STAFF_RUNE[staff]);
    const alchs = pay(
        without(
            [
                ['Nature rune', 1],
                ['Fire rune', 5],
            ],
            staffs.find(s => s === 'Staff of fire'),
        ),
        JUNK.reduce((n, r) => n + have(r), 0),
    );
    let casts = 0;
    let xp = alchs * ALCH_XP;
    const worn = STAFFS.filter(s => staffs.includes(s));
    for (const staff of worn.length > 0 ? worn : [undefined])
        for (const spell of CAST_ORDER[staff ?? 'Staff of air']) {
            const n = pay(without(Object.entries(COMBAT_SPELLS[spell].runes), staff), Infinity);
            casts += n;
            xp += n * castXp(spell);
        }
    const teleports = pay(
        without(
            [
                ['Law rune', 1],
                ['Air rune', 5],
            ],
            staffs.find(s => s === 'Staff of air'),
        ),
        Math.max(0, have('Law rune') - (casts > 0 ? 1 : 0)),
    );
    return { xp: xp + teleports * TELE_XP, casts, alchs, teleports };
}

const kept = new Map<string, Mix>();
/** The fewest ticks to Magic 99; with too few runes anywhere, the most XP. */
export function magicMix(input: MixInput): Mix {
    const key = JSON.stringify(input);
    const known = kept.get(key);
    if (known) return known;
    const { owned = [], sold = STAFFS } = input;
    const can = STAFFS.filter(s => owned.includes(s) || sold.includes(s));
    const sets = [can, ...(can.length > 1 ? can.map(s => [s]) : [])];
    const all = sets.flatMap(staffs => [withStaffs(input, staffs, false), withStaffs(input, staffs, true)]);
    const mix = all.reduce((a, b) =>
        a.enough !== b.enough ? (a.enough ? a : b) : (a.enough ? b.ticks < a.ticks : b.xp > a.xp) ? b : a,
    );
    // the plans ask for a few at a time, again and again
    if (kept.size > 200) kept.clear();
    kept.set(key, mix);
    return mix;
}
