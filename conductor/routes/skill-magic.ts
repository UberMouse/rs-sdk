// Magic 99 on a fresh Iron Man, whatever the Magic Guild's shelf holds. Coins at Ardougne and Magic 66 through the bars of Port
// Sarim jail (the Guild's door), as routes/skill-smithing.ts; back to Ardougne for the runes' coins; at the Guild the mix of
// runes its shelf makes cheapest (plans/lib/magic-mix.ts); then teleports, spells at the jail and alchs to 99. A shelf that is
// barer than the coins were reckoned for costs one more way to the Knights.
// Start: by the Guild's shelf as seen right before it, every line of it, with `bun conductor/tools/magic-shelf.ts '<shelf>'`: its ticks
// are those of a run without a death. YES to 14,900: a run 1,000 slower (played: 16,015 at 15,020) or the dearest death (about 8,600)
// is still under the record of 24,243, both together may end some 200 over it. NO from 19,900 or with both staffs gone. Between them
// do not start, ask the Conductor, with the three figures it prints: they decide nothing by themselves.
// The runes are bought some 11,100 ticks after the start, from a shelf others buy from meanwhile. Too bare, `guild-mix` ends `short-coins`
// within 150 ticks of the way there and the route goes back to the Knights and Paladins. With Natures, Laws, Bloods, Deaths and Chaos
// all bought out that made 26,648 ticks (played): give up there, and do not play on. The waits at a shelf with nothing at all
// (`refill`) were never met in play, only on scripted worlds.
// A stop by hand only at the jail's cells or with no hit taken for 20 ticks: with a foe on the bot it was never played here.
// Where to end a run by hand of its host, in no fight, and report it: dead at Magic 1 with the elements of Betty's shelf gone, as the wait
// by her ends only at the leg's 4,000 ticks and the next legs wait again: a new account is quicker. And when `mix-casts-2` fails, the last
// leg there is after a late death: a second death or a short shelf ended it, and a blind restart begins at the coins again.
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute, type Leg } from '@conductor/lib/route';
import { onTutorialIsland } from '@conductor/lib/route-bank';
import { FIRST_STOP_COINS, JAIL_CHAOS } from '@conductor/plans/fresh-knights';
import { loaded, magicDone } from '@conductor/plans/lib/magic-way';
import { inArdougne } from '@conductor/plans/lib/sail';
import { MORE_CHAOS } from '@conductor/plans/more-chaos';
import runeCoins from '@conductor/plans/rune-coins';
import talk from '@conductor/tasks/talk';

/** More than the tutorial gives. */
const BOUGHT_AIR = 100;
/** The Magic Guild's. */
const doorOpens = (v: PlanView) => v.level('Magic') >= 66;
const casting = (v: PlanView) => v.level('Magic') > 1;
/** The first stop is over, as routes/skill-smithing.ts has it: its coins and Chaos runes, and once under way the runes alone. */
const opened = (v: PlanView) =>
    casting(v) ||
    (v.inv('Chaos rune') >= JAIL_CHAOS &&
        (v.coins >= FIRST_STOP_COINS || !inArdougne(v) || v.inv('Air rune') >= BOUGHT_AIR));

/** Coins, runes and casts, the coins by the shelf as last seen. */
const round = (n: '' | '-2' | '-3'): Leg[] => [
    {
        name: `mix-coins${n}`,
        plan: 'rune-coins',
        // by the shelf seen: the coins it asks for are held or banked, or the runes bought
        until: runeCoins.until!,
        alsoTrains: ['Thieving'],
        maxTicks: 14_000,
        // the runes and coins of the first stop are cast or banked: Men and the ships again, 400 ticks
        restartsOnDeath: 3,
    },
    {
        name: `mix-runes${n}`,
        plan: 'guild-mix',
        until: loaded,
        deadEnds: ['short-coins'],
        maxTicks: 3_000,
        restartsOnDeath: 1,
    },
];
const casts = (n: '' | '-2'): Leg => ({
    name: `mix-casts${n}`,
    plan: 'runes-to-99',
    until: magicDone,
    // the last one fails instead: a route that ends short of 99 must not count as complete, and played again it begins at the coins
    ...(n === '' && { deadEnds: ['no-casts'] }),
    maxTicks: 12_000,
});

const legs: Leg[] = [
    {
        name: 'magic-tutorial',
        task: talk,
        params: { npc: 'RuneScape Guide', choices: ['Yes'] },
        until: v => !onTutorialIsland(v.x, v.z),
        maxTicks: 200,
    },
    {
        name: 'magic-first-coins',
        plan: 'fresh-knights',
        until: opened,
        // its goal names no Thieving, which is how one sees that it gets on between two deaths; the later legs stop at the second
        alsoTrains: ['Thieving'],
        maxTicks: 9_000,
        // Its catches at 10 Hitpoints: a death takes the coins, and the Men at Lumbridge pay the ships again.
        restartsOnDeath: 3,
    },
    { name: 'jail-to-66', plan: 'jail-magic', until: doorOpens, deadEnds: ['no-casts'], maxTicks: 4_000 },
    {
        name: 'jail-chaos',
        plan: 'more-chaos',
        until: v => doorOpens(v) || v.inv('Chaos rune') >= MORE_CHAOS,
        maxTicks: 4_000,
    },
    { name: 'jail-to-66-2', plan: 'jail-magic', until: doorOpens, maxTicks: 4_000 },
    ...round(''),
    ...round('-2'),
    casts(''),
    ...round('-3'),
    casts('-2'),
];

// The clock is time logged in, and nobody sits a sold-out shelf out logged out: every leg goes on with what there is.
export default defineRoute({ name: 'skill-magic', readsShelves: true, legs: legs.map(leg => ({ ...leg, waits: 0 })) });
