// Whether routes/skill-magic.ts should be started on the Magic Guild's shelf as just seen: what its plans would buy there for Magic
// 66 to 99, what that costs, and the ticks of the whole run: without a death, and with a slow run and the dearest one on top.
//
//   bun conductor/tools/magic-shelf.ts '{"Nature rune":137,"Law rune":354, ... }'     every rune and both staffs, as in shelves.json
import {
    COINS_A_TICK,
    type Counts,
    GUILD_RUNES,
    type GuildRune,
    magicMix,
    type Mix,
    RUNES,
    STAFFS,
    TELE_XP,
} from '../plans/lib/magic-mix';
import { WORTH } from '../plans/lib/magic-way';
import { xpForLevel } from '../lib/xp';
import { fail } from '../lib/util';
import { verdict } from './lib/magic-shelf';

/** The whole run played with this shelf, its ticks (15,020 and 15,048), and what its plans had left from the jail. */
const PLAYED: Counts = { 'Nature rune': 117, 'Law rune': 290, 'Blood rune': 350 };
const PLAYED_TICKS = 15_020;
const LEFT: Counts = { 'Chaos rune': 22, 'Air rune': 43, 'Mind rune': 7 };
/** More coins than the played run brought: one way back to the Knights, and what the reckoning is short of play there. */
const PURSE = 102_000;
const SECOND_WAY = 1_000;
/** Bought this long after the start, and the ticks a rune on the shelf takes to come back. */
const BOUGHT_AT = 11_100;
const BACK_IN: Record<string, number> = {
    'Nature rune': 300,
    'Law rune': 300,
    'Blood rune': 300,
    'Death rune': 150,
    'Chaos rune': 100,
};
const ELEMENT_BACK_IN = 18;
/** From a death to the Knights again, from there to the runes, and what the reckoning was short of a death played. */
const TO_KNIGHTS = 600;
const TO_RUNES = 220;
const SHORT_OF_PLAY = 850;
const TELE_TICKS = 4;
const SLOW_RUN = 1_000;

const ticksOf = (m: Mix) => m.play + m.coins / COINS_A_TICK;
const sold = (shelf: Record<string, number>) => STAFFS.filter(s => shelf[s]! > 0);
const quickest = (shelf: Record<string, number>, xp = xpForLevel(66), held: Counts = LEFT): Mix =>
    WORTH.map(coinsATick =>
        magicMix({ xp, held, shelf, owned: [], sold: sold(shelf), paladins: true, coinsATick }),
    ).reduce((a, m) => ((a.enough === m.enough ? ticksOf(m) < ticksOf(a) : m.enough) ? m : a));

const later = (shelf: Record<string, number>, ticks: number) =>
    Object.fromEntries(
        Object.entries(shelf).map(([r, n]) => {
            const full = GUILD_RUNES[r as GuildRune]?.[0];
            return [r, full ? Math.min(full, n + Math.floor(ticks / (BACK_IN[r] ?? ELEMENT_BACK_IN))) : n];
        }),
    );
/**
 * What a death on reaching the jail costs, the teleports cast and every other rune lost: the runes are bought again off the shelf
 * the first purchase left. The staffs are back by then.
 */
function lateDeath(shelf: Record<string, number>): number {
    const first = quickest(shelf);
    const left = Object.fromEntries(Object.entries(shelf).map(([r, n]) => [r, n - (first.buy[r as GuildRune] ?? 0)]));
    const xp = xpForLevel(66) + first.teleports * TELE_XP;
    let away = 0;
    let again = first;
    for (let i = 0; i < 5; i++) {
        again = quickest({ ...later(left, away), 'Staff of fire': 2, 'Staff of air': 2 }, xp, {});
        away = TO_KNIGHTS + again.coins / COINS_A_TICK;
    }
    return Math.round(away + TO_RUNES + again.play - (first.play - first.teleports * TELE_TICKS) + SHORT_OF_PLAY);
}

const usage = `usage: bun conductor/tools/magic-shelf.ts '{"Nature rune":137, ... every rune and both staffs}'`;
let shelf: Record<string, number>;
try {
    shelf = JSON.parse(process.argv[2] ?? '');
} catch {
    fail(usage, 2);
}
const lines: string[] = [...RUNES, ...STAFFS];
const unknown = Object.keys(shelf).filter(k => !lines.includes(k));
if (unknown.length > 0) fail(`not on the Guild's shelf: ${unknown.join(', ')}`, 2);
// the route takes a line that is not named as sold out
const unnamed = lines.filter(l => !Number.isInteger(shelf[l]) || shelf[l]! < 0);
if (unnamed.length > 0) fail(`no count for: ${unnamed.join(', ')}`, 2);

const mix = quickest(shelf);
for (const r of RUNES) if (mix.buy[r]) console.log(`${r}: ${mix.buy[r]} of ${shelf[r]}`);
console.log(`staffs: ${mix.staffs.join(', ') || 'none'}; Chaos runes from the Paladins: ${mix.steal}`);
const more = mix.coins > PURSE ? SECOND_WAY : 0;
const ticks = Math.round(
    PLAYED_TICKS + ticksOf(mix) - ticksOf(quickest({ ...PLAYED, 'Staff of fire': 2, 'Staff of air': 2 })) + more,
);
console.log(`${mix.coins} coins, ${ticks} ticks without a death: ${verdict(ticks, sold(shelf).length, mix.enough)}`);
const death = lateDeath(later(shelf, BOUGHT_AT));
console.log(
    `the dearest late death ${death}; with it and a slow run (${SLOW_RUN}) ${ticks + death + SLOW_RUN} of 24243`,
);
