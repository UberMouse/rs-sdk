// Whether routes/skill-magic.ts should be started on the Magic Guild's shelf as just seen: what its plans would buy there for Magic
// 66 to 99, what that costs, and the ticks of the whole run without a death.
//
//   bun conductor/tools/magic-shelf.ts '{"Nature rune":137,"Law rune":354, ... }'     every rune and both staffs, as in shelves.json
import { COINS_A_TICK, type Counts, magicMix, type Mix, RUNES, STAFFS } from '../plans/lib/magic-mix';
import { WORTH } from '../plans/lib/magic-way';
import { xpForLevel } from '../lib/xp';
import { fail } from '../lib/util';

/** The whole run played with this shelf, its ticks (15,020 and 15,048), and what its plans had left from the jail. */
const PLAYED: Counts = { 'Nature rune': 117, 'Law rune': 290, 'Blood rune': 350 };
const PLAYED_TICKS = 15_020;
const LEFT: Counts = { 'Chaos rune': 22, 'Air rune': 43, 'Mind rune': 7 };
/** More coins than the played run brought: one way back to the Knights, and what the reckoning is short of play there. */
const PURSE = 102_000;
const SECOND_WAY = 1_000;
/** One death with the coins on it, 7,100 to 7,600 ticks, still fits under the record of 24,243. */
const YES_TO = 16_500;
const NO_FROM = 19_900;

const ticksOf = (m: Mix) => m.play + m.coins / COINS_A_TICK;
const sold = (shelf: Record<string, number>) => STAFFS.filter(s => shelf[s]! > 0);
const quickest = (shelf: Record<string, number>): Mix =>
    WORTH.map(coinsATick =>
        magicMix({ xp: xpForLevel(66), held: LEFT, shelf, owned: [], sold: sold(shelf), paladins: true, coinsATick }),
    ).reduce((a, m) => ((a.enough === m.enough ? ticksOf(m) < ticksOf(a) : m.enough) ? m : a));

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
const no = !mix.enough || sold(shelf).length === 0 || ticks >= NO_FROM;
const said = no ? 'NO' : ticks <= YES_TO ? 'YES' : 'WAIT';
console.log(`${mix.coins} coins, ${ticks} ticks without a death: ${said}`);
